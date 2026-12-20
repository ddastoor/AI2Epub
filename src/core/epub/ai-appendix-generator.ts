import type { AccountProfile, ChatMessage, ModelDefinition } from '@/core/types';
import { UNSUPPORTED_THINKING } from '@/core/models/capability-registry';
import { getProviderAdapter } from '@/core/providers';
import { buildOfflineAppendixMarkdown } from '@/core/epub/book-polish';

/**
 * Generates an optional "Key Takeaways & Glossary" Markdown appendix using the active AI model.
 * Non-destructive: does NOT modify or rewrite any conversation messages; appends cleanly as an
 * extra reference chapter at the end of the EPUB.
 */
export async function generateAiAppendixMarkdown(opts: {
  bookTitle: string;
  messages: ChatMessage[];
  account: AccountProfile;
  apiKey: string;
  model: ModelDefinition;
  signal?: AbortSignal;
}): Promise<string> {
  const { bookTitle, messages, account, apiKey, model, signal } = opts;
  const usable = messages.filter((m) => m.status !== 'error' && m.rawMarkdown.trim().length > 0);
  if (usable.length === 0) {
    return buildOfflineAppendixMarkdown(bookTitle, messages);
  }

  // Build a bounded transcript digest (~28,000 chars max) so even huge chats stay well inside context
  const maxChars = 28_000;
  let total = 0;
  const excerptParts: string[] = [];
  for (const m of usable) {
    const prefix = m.role === 'user' ? 'QUESTION' : 'ANSWER';
    const chunk = `${prefix}${m.isStarred ? ' [STARRED]' : ''}:\n${m.rawMarkdown.slice(0, 2400)}\n`;
    if (total + chunk.length > maxChars) break;
    excerptParts.push(chunk);
    total += chunk.length;
  }

  const prompt = [
    `Create a concise, publication-grade ebook back-matter appendix in clean Markdown for the book titled "${bookTitle}".`,
    'Include exactly two sections:',
    '1. `## Key Takeaways` — 5 to 8 crisp bullet points capturing the most valuable insights and conclusions.',
    '2. `## Glossary of Key Concepts` — 6 to 12 concise `**Term**: clear one-sentence definition.` bullets for important terms introduced in the discussion.',
    'Do not include conversational filler, greetings, or meta commentary. Output pure Markdown only.',
    '',
    'Source Discussion Excerpts:',
    excerptParts.join('\n---\n'),
  ].join('\n');

  const adapter = getProviderAdapter(account.providerId);
  const res = await adapter.streamChat(
    {
      apiKey,
      baseUrl: account.customBaseUrl,
      model,
      systemPrompt:
        'You are a careful non-fiction book editor writing concise, accurate ebook back-matter appendices in Markdown.',
      messages: [{ role: 'user', content: prompt }],
      thinkingCapability: UNSUPPORTED_THINKING,
      maxOutputTokens: 1600,
      signal,
    },
    () => {
      // silent accumulation
    },
  );

  const finalText = (res.fullText || '').trim();
  return finalText.length >= 40
    ? finalText
    : buildOfflineAppendixMarkdown(bookTitle, messages);
}
