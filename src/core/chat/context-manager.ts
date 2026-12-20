import type { ChatAttachment, ChatMessage, ContextStrategyState, ModelDefinition } from '@/core/types';

export interface ContextAssessment {
  estimatedInputTokens: number;
  reservedOutputTokens: number;
  availableInputBudget: number;
  modelContextWindow: number;
  exceedsLimit: boolean;
  utilizationRatio: number;
  totalMessages: number;
  recommendedKeepCount: number;
}

export interface PreparedApiContext {
  messagesToSend: Array<{
    role: 'user' | 'assistant';
    content: string;
    attachments?: ChatAttachment[];
  }>;
  systemPromptWithContext: string;
  omittedMessageCount: number;
  usedStrategy: ContextStrategyState['mode'];
}

/**
 * Conservative heuristic token estimator (~3.6 chars/token + per-message framing overhead)
 * so warnings trigger reliably before providers reject requests with context_length_exceeded.
 */
export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 3.6) + 8;
}

export function assessConversationContext(
  messages: ChatMessage[],
  systemPrompt: string,
  model: ModelDefinition | undefined,
  draftInputText = '',
): ContextAssessment {
  const modelContextWindow = model?.contextWindow ?? 128_000;
  const reservedOutputTokens = Math.min(
    Math.max(4096, Math.floor(modelContextWindow * 0.15)),
    model?.maxOutputTokens ?? 16_384,
  );
  const availableInputBudget = Math.max(2048, modelContextWindow - reservedOutputTokens);

  const usableMessages = messages.filter(
    (m) => (m.role === 'user' || m.role === 'assistant') && m.rawMarkdown.trim().length > 0,
  );

  let estimatedInputTokens = estimateTextTokens(systemPrompt) + estimateTextTokens(draftInputText);
  const perMessageTokens = usableMessages.map((m) => estimateTextTokens(m.rawMarkdown));
  for (const t of perMessageTokens) {
    estimatedInputTokens += t;
  }

  // Compute how many recent messages fit cleanly inside 85% of input budget
  const targetBudget = Math.floor(availableInputBudget * 0.85) - estimateTextTokens(systemPrompt) - estimateTextTokens(draftInputText);
  let acc = 0;
  let keepCount = 0;
  for (let i = perMessageTokens.length - 1; i >= 0; i--) {
    if (acc + perMessageTokens[i] > targetBudget && keepCount >= 2) {
      break;
    }
    acc += perMessageTokens[i];
    keepCount++;
  }

  return {
    estimatedInputTokens,
    reservedOutputTokens,
    availableInputBudget,
    modelContextWindow,
    exceedsLimit: estimatedInputTokens > availableInputBudget,
    utilizationRatio: Math.min(2, estimatedInputTokens / availableInputBudget),
    totalMessages: usableMessages.length,
    recommendedKeepCount: Math.max(2, keepCount),
  };
}

/**
 * Prepares the outbound API messages according to the user's explicit context strategy.
 * Never mutates or deletes stored messages in IndexedDB/SQLite.
 */
export function prepareMessagesForApi(
  messages: ChatMessage[],
  systemPrompt: string,
  strategy: ContextStrategyState | undefined,
): PreparedApiContext {
  const usable = messages.filter(
    (m) =>
      (m.role === 'user' || m.role === 'assistant') &&
      (m.rawMarkdown.trim().length > 0 || (m.attachments && m.attachments.length > 0)),
  );

  const mode = strategy?.mode ?? 'full';

  if (mode === 'sliding_window' && strategy?.slidingWindowKeepCount) {
    const keep = Math.max(2, strategy.slidingWindowKeepCount);
    if (usable.length > keep) {
      // Preserve first user message for grounding + latest (keep - 1) messages
      const firstMsg = usable[0];
      const recent = usable.slice(-(keep - 1));
      const omitted = usable.length - (1 + recent.length);
      const preamble = [
        systemPrompt.trim(),
        `[Context Management Note: This long conversation has ${usable.length} total messages stored locally. To fit the active model's context window, ${omitted} middle messages are omitted from this API call while the opening message and the most recent ${recent.length} messages are included.]`,
      ]
        .filter(Boolean)
        .join('\n\n');

      return {
        messagesToSend: [firstMsg, ...recent].map((m) => ({
          role: m.role as 'user' | 'assistant',
          content: m.rawMarkdown,
          attachments: m.attachments,
        })),
        systemPromptWithContext: preamble,
        omittedMessageCount: omitted,
        usedStrategy: 'sliding_window',
      };
    }
  }

  if (mode === 'summary_checkpoint' && strategy?.summaryText && strategy.summarizedUpToSequence !== undefined) {
    const recentAfterSummary = usable.filter(
      (m) => m.sequenceIndex > (strategy.summarizedUpToSequence ?? -1),
    );
    const omitted = usable.length - recentAfterSummary.length;
    const preamble = [
      systemPrompt.trim(),
      `[Non-Destructive Conversation Context Summary covering earlier messages #1–#${omitted}]:\n${strategy.summaryText.trim()}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    return {
      messagesToSend: recentAfterSummary.map((m) => ({
        role: m.role as 'user' | 'assistant',
        content: m.rawMarkdown,
        attachments: m.attachments,
      })),
      systemPromptWithContext: preamble,
      omittedMessageCount: omitted,
      usedStrategy: 'summary_checkpoint',
    };
  }

  return {
    messagesToSend: usable.map((m) => ({
      role: m.role as 'user' | 'assistant',
      content: m.rawMarkdown,
      attachments: m.attachments,
    })),
    systemPromptWithContext: systemPrompt.trim(),
    omittedMessageCount: 0,
    usedStrategy: 'full',
  };
}
