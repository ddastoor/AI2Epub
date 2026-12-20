import type { ChatMessage, EpubExportSettings } from '@/core/types';

/**
 * Curates which persisted messages are compiled into an EPUB edition.
 * 100% non-destructive: never modifies or deletes messages in the saved conversation.
 */
export function curateMessagesForEpub(
  allPersistedMessages: ChatMessage[],
  settings: Pick<
    EpubExportSettings,
    'includedMessageIds' | 'starredOnly' | 'skipErroredTurns' | 'bookPolishMode' | 'includeUserQuestions'
  >,
): ChatMessage[] {
  const ordered = [...allPersistedMessages]
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .sort((a, b) => a.sequenceIndex - b.sequenceIndex || a.createdAt.localeCompare(b.createdAt));

  let selected = ordered;

  if (settings.includedMessageIds && settings.includedMessageIds.length > 0) {
    const allowed = new Set(settings.includedMessageIds);
    selected = selected.filter((m) => allowed.has(m.id));
  } else if (settings.starredOnly) {
    const starredSet = new Set<string>();
    for (let i = 0; i < selected.length; i++) {
      const m = selected[i];
      if (m.isStarred) {
        starredSet.add(m.id);
        // When a user stars an AI answer and wants questions included, preserve its paired prompt for context
        if (
          settings.includeUserQuestions !== false &&
          m.role === 'assistant' &&
          i > 0 &&
          selected[i - 1].role === 'user'
        ) {
          starredSet.add(selected[i - 1].id);
        }
      }
    }
    selected = selected.filter((m) => starredSet.has(m.id));
  }

  if (settings.skipErroredTurns || settings.bookPolishMode) {
    selected = selected.filter(
      (m) =>
        m.status !== 'error' &&
        (Boolean(m.rawMarkdown && m.rawMarkdown.trim().length > 0) ||
          Boolean(m.attachments && m.attachments.length > 0)),
    );
  }

  return selected;
}

const OPENER_LINE_PATTERNS: RegExp[] = [
  /^(?:sure|certainly|of course|absolutely|great question|excellent question|good question|happy to help|glad to help|yes)[!.,:\s—–-]*(?:here(?:'s| is)|let(?:'s| us)|below(?:'s| is)|i(?:'d| would) be happy to|i can|this is)[^\n]*$/i,
  /^(?:here(?:'s| is) (?:a |an |the )?(?:comprehensive |detailed |clear |concise |complete |quick |structured )?(?:breakdown|overview|explanation|guide|summary|comparison|look|deep[- ]dive|answer)[^\n]*:?\s*)$/i,
  /^(?:certainly|sure|of course|absolutely|great question|excellent question)[!.]?\s*$/i,
];

const CLOSER_LINE_PATTERNS: RegExp[] = [
  /^(?:let me know if (?:you(?:'d| would) like|you want|you have|there(?:'s| is))[^\n]*)$/i,
  /^(?:feel free to (?:ask|reach out|let me know)[^\n]*)$/i,
  /^(?:(?:i )?hope this helps[!.,\s]*(?:let me know|feel free|if you)[^\n]*|(?:i )?hope this helps[!.]?)$/i,
  /^(?:would you like (?:me to|to explore|to dive|more)[^\n]*\??)$/i,
  /^(?:if you(?:'d| would) like (?:me to|to dive|to explore|more)[^\n]*)$/i,
  /^(?:if you have any (?:more |further |other )?questions[^\n]*)$/i,
];

/**
 * Non-destructive "Book Polish" pass applied ONLY to compiled EPUB XHTML.
 * Strips chatty AI filler openers and closers while leaving headings, prose, math,
 * code blocks, tables, and the persisted conversation completely untouched.
 */
export function polishAssistantMarkdownForBook(rawMarkdown: string): string {
  const original = rawMarkdown.replace(/\r\n/g, '\n').trim();
  if (!original) return original;

  // Split into blank-line-separated blocks while keeping fenced code blocks intact
  const paragraphs = splitPreservingCodeFences(original);
  if (paragraphs.length <= 1) {
    return original;
  }

  let start = 0;
  let end = paragraphs.length;

  // Check opening paragraph (never strip headings, lists, code fences, tables, or math)
  const first = paragraphs[0].trim();
  if (
    !first.startsWith('#') &&
    !first.startsWith('```') &&
    !first.startsWith('|') &&
    !first.startsWith('$$') &&
    first.length <= 220 &&
    OPENER_LINE_PATTERNS.some((re) => re.test(first))
  ) {
    start = 1;
  }

  // Check closing paragraph(s) (up to 2 trailing filler paragraphs)
  for (let pass = 0; pass < 2 && end - start > 1; pass++) {
    const last = paragraphs[end - 1].trim();
    if (
      !last.startsWith('#') &&
      !last.startsWith('```') &&
      !last.startsWith('|') &&
      !last.startsWith('$$') &&
      last.length <= 260 &&
      CLOSER_LINE_PATTERNS.some((re) => re.test(last))
    ) {
      end--;
    } else {
      break;
    }
  }

  const candidate = paragraphs.slice(start, end).join('\n\n').trim();
  // Safety guarantee: never discard substantial content
  if (!candidate || candidate.length < original.length * 0.4) {
    return original;
  }
  return candidate;
}

function splitPreservingCodeFences(markdown: string): string[] {
  const lines = markdown.split('\n');
  const blocks: string[] = [];
  let current: string[] = [];
  let inFence = false;

  for (const line of lines) {
    if (/^\s*(`{3,}|~{3,})/.test(line)) {
      inFence = !inFence;
      current.push(line);
      continue;
    }
    if (!inFence && line.trim() === '') {
      if (current.length > 0) {
        blocks.push(current.join('\n'));
        current = [];
      }
      continue;
    }
    current.push(line);
  }
  if (current.length > 0) {
    blocks.push(current.join('\n'));
  }
  return blocks;
}

/**
 * Deterministic offline Key Takeaways & Glossary builder (zero API cost fallback).
 */
export function buildOfflineAppendixMarkdown(
  bookTitle: string,
  messages: ChatMessage[],
): string {
  const headings: string[] = [];
  const glossaryMap = new Map<string, string>();
  const starredQuotes: string[] = [];

  for (const msg of messages) {
    if (msg.role !== 'assistant' || msg.status === 'error') continue;
    const text = msg.rawMarkdown || '';

    if (msg.isStarred) {
      const firstSubstantive = text
        .replace(/```[\s\S]*?```/g, '')
        .split('\n')
        .map((l) => l.trim())
        .find((l) => l.length > 24 && !l.startsWith('#'));
      if (firstSubstantive && starredQuotes.length < 6) {
        starredQuotes.push(firstSubstantive.slice(0, 220));
      }
    }

    for (const line of text.split('\n')) {
      const hMatch = /^#{1,3}\s+(.+)$/.exec(line.trim());
      if (hMatch) {
        const clean = hMatch[1].replace(/[*_`]/g, '').trim();
        if (clean.length >= 4 && headings.length < 12 && !headings.includes(clean)) {
          headings.push(clean);
        }
      }

      // Extract bolded definitions such as "- **Consensus**: Agreement among nodes..."
      const defMatch = /^(?:[-*•]\s+)?\*\*([^*]{2,48})\*\*\s*(?:[:—–-]\s+)(.{12,220})$/.exec(
        line.trim(),
      );
      if (defMatch) {
        const term = defMatch[1].trim();
        const def = defMatch[2].replace(/\s+/g, ' ').trim();
        if (!glossaryMap.has(term.toLowerCase()) && glossaryMap.size < 16) {
          glossaryMap.set(term.toLowerCase(), `**${term}**: ${def}`);
        }
      }
    }
  }

  const sections: string[] = [
    `This reference appendix summarizes the major themes and terms discussed in *${bookTitle}*. All preceding chapters preserve the complete original conversation.`,
  ];

  if (headings.length > 0) {
    sections.push(
      '## Key Topics Covered\n\n' + headings.map((h) => `- ${h}`).join('\n'),
    );
  }

  if (starredQuotes.length > 0) {
    sections.push(
      '## Starred Highlights\n\n' + starredQuotes.map((q) => `> ${q}`).join('\n\n'),
    );
  }

  if (glossaryMap.size > 0) {
    sections.push(
      '## Key Concepts & Glossary\n\n' + Array.from(glossaryMap.values()).map((g) => `- ${g}`).join('\n'),
    );
  }

  if (headings.length === 0 && glossaryMap.size === 0 && starredQuotes.length === 0) {
    sections.push(
      '## Key Takeaways\n\n- Review the chapters above for the complete chronological discussion and technical notes.',
    );
  }

  return sections.join('\n\n');
}
