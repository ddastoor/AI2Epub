import type { AccountProfile, ChapterBreakSpec, ChatMessage, ModelDefinition } from '@/core/types';
import { getProviderAdapter } from '@/core/providers';
import { UNSUPPORTED_THINKING } from '@/core/models/capability-registry';

/**
 * Optional AI-assisted chapter boundary & title planner for EPUB Option C.
 * Strictly asks the model ONLY for JSON split indices and chapter titles —
 * the original message text is NEVER rewritten, summarized, or omitted.
 */
export async function suggestChapterBreaksWithAi(params: {
  messages: ChatMessage[];
  account: AccountProfile;
  apiKey: string;
  model: ModelDefinition;
  signal?: AbortSignal;
}): Promise<ChapterBreakSpec[]> {
  const chronological = params.messages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .sort((a, b) => a.sequenceIndex - b.sequenceIndex);

  if (chronological.length <= 2) {
    return [{ startMessageIndex: 0, title: 'Discussion' }];
  }

  // Send compact numbered previews (never asking the AI to rewrite the full messages)
  const indexSummary = chronological
    .map((m, idx) => {
      const snippet = m.rawMarkdown.replace(/\s+/g, ' ').trim().slice(0, 180);
      return `[${idx}] (${m.role}): ${snippet}`;
    })
    .join('\n');

  const prompt = [
    'Organize the following numbered conversation messages into logical topical chapters.',
    'Return ONLY valid JSON — an array of objects with "startMessageIndex" (integer, starting at 0, strictly increasing) and "title" (concise book chapter title).',
    'Do NOT rewrite or omit any messages. Every index from 0 to the end will be grouped between consecutive startMessageIndex values.',
    '',
    indexSummary,
  ].join('\n');

  const adapter = getProviderAdapter(params.account.providerId);
  const result = await adapter.streamChat(
    {
      apiKey: params.apiKey,
      baseUrl: params.account.customBaseUrl,
      model: params.model,
      messages: [{ role: 'user', content: prompt }],
      systemPrompt: 'You output strict JSON arrays only with no Markdown commentary.',
      thinkingCapability: UNSUPPORTED_THINKING,
      maxOutputTokens: 1024,
      signal: params.signal,
    },
    () => {
      // silent accumulation
    },
  );

  const jsonMatch = /\[[\s\S]*\]/.exec(result.fullText);
  if (!jsonMatch) {
    throw new Error('Model did not return a JSON array of chapter breaks.');
  }

  const parsed = JSON.parse(jsonMatch[0]) as Array<{
    startMessageIndex?: unknown;
    title?: unknown;
  }>;

  const validBreaks: ChapterBreakSpec[] = [];
  for (const item of parsed) {
    const idx = Number(item.startMessageIndex);
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    if (Number.isInteger(idx) && idx >= 0 && idx < chronological.length && title) {
      validBreaks.push({ startMessageIndex: idx, title: title.slice(0, 72) });
    }
  }

  if (validBreaks.length === 0) {
    throw new Error('AI returned no valid chapter boundary indices.');
  }

  validBreaks.sort((a, b) => a.startMessageIndex - b.startMessageIndex);
  if (validBreaks[0].startMessageIndex !== 0) {
    validBreaks.unshift({ startMessageIndex: 0, title: 'Introduction' });
  }

  return validBreaks;
}
