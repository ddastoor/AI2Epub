import type { SystemPromptPersona } from '@/core/types';

export const BUILTIN_PERSONAS: SystemPromptPersona[] = [
  {
    id: 'balanced',
    name: 'Balanced Assistant',
    description: 'Clear, structured explanations with headings, tables, and code blocks.',
    systemPrompt:
      'You are a thoughtful, thorough AI assistant. Structure long explanations clearly with headings, lists, tables, and well-formatted code blocks when helpful.',
    isBuiltin: true,
  },
  {
    id: 'book_author',
    name: 'Book Author (EPUB Mode)',
    description: 'Rich narrative prose & clean chapter structure ready for Kindle and Kobo.',
    systemPrompt:
      'Write in polished, long-form non-fiction book prose suitable for reading on an e-reader. Use clear Markdown headings, cohesive paragraphs, concrete historical or technical examples, and avoid conversational filler like "Sure! Here is..." or closing pleasantries.',
    isBuiltin: true,
  },
  {
    id: 'socratic_tutor',
    name: 'Socratic Tutor',
    description: 'Builds deep intuition step-by-step with analogies and mental models.',
    systemPrompt:
      'Act as an extraordinary patient tutor. Start with a vivid real-world mental model or analogy, build up the underlying mechanics step by step, highlight common misconceptions, and end with 2 brief thought-provoking self-check questions.',
    isBuiltin: true,
  },
  {
    id: 'technical_reviewer',
    name: 'Strict Technical Reviewer',
    description: 'Rigorous engineering analysis of edge cases, failure modes, and trade-offs.',
    systemPrompt:
      'Act as a principal staff engineer performing a rigorous technical review. Focus on correctness, edge cases, failure modes, performance trade-offs, security implications, and concrete code/architecture recommendations without fluff.',
    isBuiltin: true,
  },
  {
    id: 'comparative_analyst',
    name: 'Comparative Analyst',
    description: 'Multi-perspective breakdowns with clear trade-off matrices and synthesis.',
    systemPrompt:
      'Analyze topics from multiple competing schools of thought or architectural perspectives. Present a structured comparison table, steel-man each viewpoint, explain where each excels or fails, and offer a grounded synthesis.',
    isBuiltin: true,
  },
];

export const DEFAULT_FOLLOW_UP_CHIPS: string[] = [
  'Explain this more simply with an everyday analogy.',
  'Give 3 concrete real-world examples.',
  'What are the strongest counterarguments or edge cases?',
  'Go deeper on the most important point above.',
  'Summarize the key takeaways into a concise checklist.',
];

export function getAllPersonas(customPersonas?: SystemPromptPersona[]): SystemPromptPersona[] {
  return [...BUILTIN_PERSONAS, ...(customPersonas ?? [])];
}

export function getPersonaById(
  personaId: string | undefined,
  customPersonas?: SystemPromptPersona[],
): SystemPromptPersona {
  const all = getAllPersonas(customPersonas);
  return all.find((p) => p.id === personaId) ?? BUILTIN_PERSONAS[0];
}

const TITLE_SMALL_WORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'into',
  'nor', 'of', 'on', 'or', 'over', 'per', 'the', 'to', 'vs', 'via', 'with',
]);

const KNOWN_ACRONYMS = new Map<string, string>([
  ['ssh', 'SSH'],
  ['tls', 'TLS'],
  ['ssl', 'SSL'],
  ['http', 'HTTP'],
  ['https', 'HTTPS'],
  ['api', 'API'],
  ['apis', 'APIs'],
  ['epub', 'EPUB'],
  ['pdf', 'PDF'],
  ['sql', 'SQL'],
  ['ai', 'AI'],
  ['llm', 'LLM'],
  ['llms', 'LLMs'],
  ['cpu', 'CPU'],
  ['gpu', 'GPU'],
  ['ram', 'RAM'],
  ['tcp', 'TCP'],
  ['udp', 'UDP'],
  ['dns', 'DNS'],
  ['vpn', 'VPN'],
  ['aws', 'AWS'],
  ['gcp', 'GCP'],
  ['cli', 'CLI'],
  ['ui', 'UI'],
  ['ux', 'UX'],
  ['html', 'HTML'],
  ['css', 'CSS'],
  ['js', 'JS'],
  ['ts', 'TS'],
  ['json', 'JSON'],
  ['xml', 'XML'],
  ['jwt', 'JWT'],
  ['oauth', 'OAuth'],
  ['pde', 'PDE'],
  ['kobo', 'Kobo'],
  ['kindle', 'Kindle'],
]);

/**
 * Turns a messy raw user prompt (e.g. "whats jung's archetypal model ?" or "explain ssh tunnelling")
 * into a crisp, properly title-cased conversation & default ebook title.
 */
export function polishConversationTitle(raw: string): string {
  let cleaned = raw
    .replace(/\r?\n/g, ' ')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/[#*_`>[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip common conversational prefixes so the book/chat title leads with the actual subject
  const prefixPatterns = [
    /^(?:please\s+)?(?:can|could|would)\s+you\s+(?:please\s+)?(?:explain|tell\s+me\s+about|describe|summarize|compare|help\s+me\s+understand)\s+/i,
    /^(?:please\s+)?(?:explain|describe|outline|summarize)\s+(?:to\s+me\s+)?/i,
    /^(?:what(?:'s|s|\s+is|\s+are)|who(?:'s|s|\s+is)|how\s+does|how\s+do\s+i)\s+/i,
    /^(?:tell\s+me\s+about)\s+/i,
  ];
  for (const re of prefixPatterns) {
    const stripped = cleaned.replace(re, '').trim();
    if (stripped !== cleaned && stripped.length >= 4) {
      cleaned = stripped;
      break;
    }
  }

  // Remove stray trailing punctuation clutter (" ?" or "...") and trailing "please"
  cleaned = cleaned
    .replace(/[\s?!.,;:]+$/g, '')
    .replace(/\s+please$/i, '')
    .replace(/[\s?!.,;:]+$/g, '')
    .trim();
  if (!cleaned) return 'New Conversation';

  // Cap neatly at ~62 chars on word boundary
  if (cleaned.length > 62) {
    const cut = cleaned.slice(0, 60).replace(/\s+\S*$/, '').trim();
    cleaned = cut || cleaned.slice(0, 60).trim();
  }

  // Smart Title Case while preserving acronyms & camelCase/hyphenated terms
  const words = cleaned.split(/\s+/);
  const formatted = words.map((word, idx) => {
    const match = /^([^a-zA-Z0-9]*)([a-zA-Z0-9''-]+)([^a-zA-Z0-9]*)$/.exec(word);
    if (!match) return word;
    const [, lead, core, trail] = match;
    const lower = core.toLowerCase();

    // Preserve known tech acronyms (SSH, API, EPUB, OAuth, etc.)
    const acronym = KNOWN_ACRONYMS.get(lower);
    if (acronym) return `${lead}${acronym}${trail}`;

    // Preserve words that already have internal uppercase (e.g. TypeScript, PostgreSQL, iPhone)
    if (/[a-z][A-Z]/.test(core)) return `${lead}${core}${trail}`;

    if (idx > 0 && idx < words.length - 1 && TITLE_SMALL_WORDS.has(lower)) {
      return `${lead}${lower}${trail}`;
    }

    // Capitalize hyphenated segments cleanly (e.g. "multi-model" -> "Multi-Model")
    const titled = core
      .split('-')
      .map((seg, sIdx) => {
        const segLower = seg.toLowerCase();
        const segAcronym = KNOWN_ACRONYMS.get(segLower);
        if (segAcronym) return segAcronym;
        if (sIdx > 0 && TITLE_SMALL_WORDS.has(segLower)) return segLower;
        return seg ? seg.charAt(0).toUpperCase() + seg.slice(1).toLowerCase() : seg;
      })
      .join('-');
    return `${lead}${titled}${trail}`;
  });

  return formatted.join(' ');
}

/**
 * Strips Markdown syntax cleanly so users can paste readable plain text into WhatsApp,
 * SMS, Notes, or email without raw `###` headings or `**asterisks**`.
 */
export function markdownToPlainText(markdown: string): string {
  return markdown
    .replace(/\r\n/g, '\n')
    // Unwrap fenced code blocks cleanly, keeping the code content
    .replace(/^```[a-zA-Z0-9_+-]*[^\n]*\n([\s\S]*?)^```[ \t]*$/gm, '$1')
    // Convert Markdown links [label](url) -> "label (url)"
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1 ($2)')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    // Remove image syntax ![alt](url) -> [Image: alt]
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, (_m, alt: string) => (alt ? `[Image: ${alt}]` : ''))
    // Strip heading hashes
    .replace(/^#{1,6}\s+/gm, '')
    // Convert horizontal rules to clean divider
    .replace(/^\s*(?:---|___|\*\*\*)\s*$/gm, '──────────')
    // Strip blockquote markers
    .replace(/^>\s?/gm, '')
    // Strip bold/italic/strikethrough/inline code delimiters
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    // Simplify GFM table pipes
    .replace(/^\|[ \t:|-]+\|$/gm, '')
    .replace(/^\|(.*)\|$/gm, (_m, row: string) =>
      row
        .split('|')
        .map((c) => c.trim())
        .join('  |  '),
    )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function formatQuoteReplyPrompt(selectedText: string): string {
  const cleaned = selectedText.replace(/\r\n/g, '\n').trim().slice(0, 600);
  if (!cleaned) return '';
  const quoted = cleaned
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');
  return `${quoted}\n\nRegarding the excerpt above: `;
}

// ==================== UNSENT DRAFT AUTO-SAVE ====================

const DRAFT_STORAGE_PREFIX = 'ai2epub_draft_v1_';

function draftKey(conversationId: string | null | undefined): string {
  return `${DRAFT_STORAGE_PREFIX}${conversationId || '__new__'}`;
}

export function loadUnsentDraft(conversationId: string | null | undefined): string {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return '';
    return window.localStorage.getItem(draftKey(conversationId)) ?? '';
  } catch {
    return '';
  }
}

export function saveUnsentDraft(conversationId: string | null | undefined, text: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const key = draftKey(conversationId);
    if (!text) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, text);
    }
  } catch {
    // Ignore quota errors in private browsing
  }
}

export function clearUnsentDraft(conversationId: string | null | undefined): void {
  saveUnsentDraft(conversationId, '');
}
