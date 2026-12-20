import type { ChapterBreakSpec, ChatMessage, EpubChapterMode } from '@/core/types';

export interface OrganizedChapter {
  index: number; // 1-based
  id: string;
  filename: string;
  title: string;
  messages: ChatMessage[];
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'your', 'have', 'what', 'when',
  'where', 'which', 'about', 'into', 'more', 'some', 'would', 'could', 'should', 'there',
  'their', 'they', 'them', 'then', 'than', 'also', 'just', 'like', 'make', 'does', 'here',
  'been', 'were', 'will', 'how', 'why', 'can', 'you', 'are', 'was', 'not', 'but', 'all',
  'use', 'using', 'used', 'please', 'explain', 'tell', 'give', 'help', 'want', 'need',
]);

function extractTerms(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  const words = text
    .toLowerCase()
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/);
  for (const w of words) {
    if (w.length < 3 || STOPWORDS.has(w) || /^\d+$/.test(w)) continue;
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  return counts;
}

function cosineSimilarity(a: Map<string, number>, b: Map<string, number>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [, v] of a) normA += v * v;
  for (const [, v] of b) normB += v * v;
  for (const [k, v] of a) {
    const bv = b.get(k);
    if (bv) dot += v * bv;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function deriveShortTitle(text: string, fallback: string): string {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines) {
    const headingMatch = /^#{1,4}\s+(.+)$/.exec(line);
    if (headingMatch) {
      return cleanTitle(headingMatch[1], fallback);
    }
  }
  const firstSentence = text
    .replace(/```[\s\S]*?```/g, '')
    .replace(/[#*_`>\[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(/(?<=[.!?])\s+/)[0];
  return cleanTitle(firstSentence || fallback, fallback);
}

function cleanTitle(raw: string, fallback: string): string {
  const normalized = raw
    .replace(/[#*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return fallback;
  if (normalized.length <= 68) return normalized;
  const cut = normalized.slice(0, 65).replace(/\s+\S*$/, '');
  return `${cut || normalized.slice(0, 65)}...`;
}

/**
 * Deterministic offline logical topic-shift detector (Option C).
 * Groups chronological messages into coherent topical chapters without modifying or omitting
 * a single message.
 */
export function computeAutoLogicalChapterBreaks(messages: ChatMessage[]): ChapterBreakSpec[] {
  const ordered = messages.filter((m) => m.role === 'user' || m.role === 'assistant');
  if (ordered.length === 0) {
    return [{ startMessageIndex: 0, title: 'Conversation' }];
  }

  // Group into logical exchanges starting on user messages
  const exchangeStarts: number[] = [];
  for (let i = 0; i < ordered.length; i++) {
    if (ordered[i].role === 'user' || exchangeStarts.length === 0) {
      exchangeStarts.push(i);
    }
  }

  if (exchangeStarts.length <= 2) {
    return [
      {
        startMessageIndex: 0,
        title: deriveShortTitle(ordered[0].rawMarkdown, 'Discussion'),
      },
    ];
  }

  const exchangeDocs: Array<{ startIdx: number; terms: Map<string, number>; primaryText: string }> =
    exchangeStarts.map((startIdx, exIdx) => {
      const endIdx = exIdx + 1 < exchangeStarts.length ? exchangeStarts[exIdx + 1] : ordered.length;
      const slice = ordered.slice(startIdx, endIdx);
      const combined = slice.map((m) => m.rawMarkdown).join('\n');
      return {
        startIdx,
        terms: extractTerms(combined),
        primaryText: slice[0]?.rawMarkdown ?? combined,
      };
    });

  const breaks: ChapterBreakSpec[] = [
    {
      startMessageIndex: exchangeDocs[0].startIdx,
      title: deriveShortTitle(exchangeDocs[0].primaryText, 'Introduction'),
    },
  ];

  let exchangesSinceBreak = 1;
  const maxExchangesPerChapter = Math.max(3, Math.ceil(exchangeDocs.length / 6));

  for (let i = 1; i < exchangeDocs.length; i++) {
    const prev = exchangeDocs[i - 1];
    const curr = exchangeDocs[i];
    const sim = cosineSimilarity(prev.terms, curr.terms);
    const explicitTopicShift = /^(now let'?s|switching topics?|moving on|next topic|part \d+|chapter \d+|another question|let'?s discuss)/i.test(
      curr.primaryText.trim(),
    );
    const hasTopHeading = /^#\s+/m.test(curr.primaryText);

    const shouldSplit =
      (explicitTopicShift && exchangesSinceBreak >= 1) ||
      (hasTopHeading && exchangesSinceBreak >= 1) ||
      (sim < 0.14 && exchangesSinceBreak >= 2) ||
      exchangesSinceBreak >= maxExchangesPerChapter;

    if (shouldSplit) {
      breaks.push({
        startMessageIndex: curr.startIdx,
        title: deriveShortTitle(curr.primaryText, `Topic ${breaks.length + 1}`),
      });
      exchangesSinceBreak = 1;
    } else {
      exchangesSinceBreak++;
    }
  }

  return breaks;
}

/**
 * Organizes messages according to the chosen chapter mode while mathematically guaranteeing
 * 100% verbatim chronological preservation of all eligible messages.
 */
export function organizeConversationIntoChapters(
  allMessages: ChatMessage[],
  mode: EpubChapterMode,
  options: {
    bookTitle: string;
    includeUserQuestions: boolean;
    customChapterBreaks?: ChapterBreakSpec[];
  },
): OrganizedChapter[] {
  const chronological = [...allMessages]
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .sort((a, b) => a.sequenceIndex - b.sequenceIndex || a.createdAt.localeCompare(b.createdAt));

  if (chronological.length === 0) {
    return [
      {
        index: 1,
        id: 'chapter-001',
        filename: 'chapters/chapter-001.xhtml',
        title: options.bookTitle || 'Conversation',
        messages: [],
      },
    ];
  }

  const filterVisible = (msgs: ChatMessage[]) =>
    options.includeUserQuestions ? msgs : msgs.filter((m) => m.role === 'assistant');

  if (mode === 'continuous') {
    const visible = filterVisible(chronological);
    return [
      {
        index: 1,
        id: 'chapter-001',
        filename: 'chapters/chapter-001.xhtml',
        title: options.bookTitle || 'Complete Conversation',
        messages: visible.length > 0 ? visible : chronological,
      },
    ];
  }

  if (mode === 'qa_chapters') {
    const rawGroups: Array<{ title: string; messages: ChatMessage[] }> = [];
    for (const msg of chronological) {
      if (msg.role === 'user' || rawGroups.length === 0) {
        rawGroups.push({
          title: deriveShortTitle(msg.rawMarkdown, `Section ${rawGroups.length + 1}`),
          messages: [msg],
        });
      } else {
        rawGroups[rawGroups.length - 1].messages.push(msg);
      }
    }

    const chapters: OrganizedChapter[] = [];
    for (const g of rawGroups) {
      const visible = filterVisible(g.messages);
      if (visible.length === 0) continue;
      const idx = chapters.length + 1;
      const padded = String(idx).padStart(3, '0');
      chapters.push({
        index: idx,
        id: `chapter-${padded}`,
        filename: `chapters/chapter-${padded}.xhtml`,
        title: g.title,
        messages: visible,
      });
    }
    return chapters.length > 0
      ? chapters
      : [
          {
            index: 1,
            id: 'chapter-001',
            filename: 'chapters/chapter-001.xhtml',
            title: options.bookTitle || 'Conversation',
            messages: chronological,
          },
        ];
  }

  // Option C: Automatic logical chapters (or verified user/AI-refined break indices)
  const rawBreaks =
    options.customChapterBreaks && options.customChapterBreaks.length > 0
      ? options.customChapterBreaks
      : computeAutoLogicalChapterBreaks(chronological);

  // Strictly normalize and guarantee 0..chronological.length-1 total coverage
  const normalizedBreaks = [...rawBreaks]
    .filter(
      (b) =>
        Number.isInteger(b.startMessageIndex) &&
        b.startMessageIndex >= 0 &&
        b.startMessageIndex < chronological.length,
    )
    .sort((a, b) => a.startMessageIndex - b.startMessageIndex);

  const deduped: ChapterBreakSpec[] = [];
  for (const b of normalizedBreaks) {
    if (deduped.length === 0 || deduped[deduped.length - 1].startMessageIndex !== b.startMessageIndex) {
      deduped.push({
        startMessageIndex: b.startMessageIndex,
        title: cleanTitle(b.title, `Chapter ${deduped.length + 1}`),
      });
    }
  }
  if (deduped.length === 0 || deduped[0].startMessageIndex !== 0) {
    deduped.unshift({
      startMessageIndex: 0,
      title: deriveShortTitle(chronological[0].rawMarkdown, 'Chapter 1'),
    });
  }

  const chapters: OrganizedChapter[] = [];
  for (let i = 0; i < deduped.length; i++) {
    const start = deduped[i].startMessageIndex;
    const end = i + 1 < deduped.length ? deduped[i + 1].startMessageIndex : chronological.length;
    const slice = filterVisible(chronological.slice(start, end));
    if (slice.length === 0) continue;
    const idx = chapters.length + 1;
    const padded = String(idx).padStart(3, '0');
    chapters.push({
      index: idx,
      id: `chapter-${padded}`,
      filename: `chapters/chapter-${padded}.xhtml`,
      title: deduped[i].title,
      messages: slice,
    });
  }

  return chapters;
}
