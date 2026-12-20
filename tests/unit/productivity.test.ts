import { describe, it, expect, beforeEach } from 'vitest';
import {
  BUILTIN_PERSONAS,
  DEFAULT_FOLLOW_UP_CHIPS,
  getAllPersonas,
  getPersonaById,
  polishConversationTitle,
  markdownToPlainText,
  formatQuoteReplyPrompt,
  loadUnsentDraft,
  saveUnsentDraft,
  clearUnsentDraft,
} from '@/core/chat/productivity-helpers';

describe('Daily Chat Productivity Helpers (v2.0.0)', () => {
  describe('polishConversationTitle', () => {
    it('strips conversational filler prefixes and formats tech acronyms cleanly', () => {
      expect(polishConversationTitle('explain ssh tunnelling')).toBe('SSH Tunnelling');
      expect(polishConversationTitle("whats jung's archetypal model ?")).toBe("Jung's Archetypal Model");
      expect(polishConversationTitle('Could you please explain oauth vs jwt for apis?')).toBe(
        'OAuth vs JWT for APIs',
      );
      expect(polishConversationTitle('how does multi-model epub export work???')).toBe(
        'Multi-Model EPUB Export Work',
      );
    });

    it('preserves camelCase identifiers and handles empty input gracefully', () => {
      expect(polishConversationTitle('Compare TypeScript and PostgreSQL indexing')).toBe(
        'Compare TypeScript and PostgreSQL Indexing',
      );
      expect(polishConversationTitle('   ???   ')).toBe('New Conversation');
    });

    it('truncates very long prompts cleanly on word boundaries', () => {
      const longPrompt =
        'Explain the historical origins and thermodynamic efficiency limits of distributed consensus protocols in high-latency satellite networks';
      const polished = polishConversationTitle(longPrompt);
      expect(polished.length).toBeLessThanOrEqual(62);
      expect(polished).not.toMatch(/\s$/);
    });
  });

  describe('markdownToPlainText', () => {
    it('strips headings, bold, inline code, links, and fences cleanly for WhatsApp/Notes/TTS', () => {
      const md = [
        '### Raft Consensus',
        '',
        'Uses **leader election** and `AppendEntries` via [Spec](https://raft.github.io).',
        '',
        '```ts',
        'const term = 1;',
        '```',
      ].join('\n');

      const plain = markdownToPlainText(md);
      expect(plain).not.toContain('###');
      expect(plain).not.toContain('**');
      expect(plain).not.toContain('```');
      expect(plain).toContain('Raft Consensus');
      expect(plain).toContain('leader election');
      expect(plain).toContain('Spec (https://raft.github.io)');
      expect(plain).toContain('const term = 1;');
    });
  });

  describe('formatQuoteReplyPrompt', () => {
    it('formats multi-line highlighted excerpts as a Markdown blockquote reply seed', () => {
      const prompt = formatQuoteReplyPrompt('Line one\nLine two');
      expect(prompt).toBe('> Line one\n> Line two\n\nRegarding the excerpt above: ');
    });

    it('returns empty string for whitespace-only selection', () => {
      expect(formatQuoteReplyPrompt('   \n  ')).toBe('');
    });
  });

  describe('Personas & Follow-up Chips', () => {
    it('provides 5 built-in personas including Book Author (EPUB Mode) and merges custom personas', () => {
      expect(BUILTIN_PERSONAS.length).toBeGreaterThanOrEqual(5);
      expect(BUILTIN_PERSONAS.some((p) => p.id === 'book_author')).toBe(true);
      expect(DEFAULT_FOLLOW_UP_CHIPS.length).toBeGreaterThanOrEqual(4);

      const custom = {
        id: 'custom_1',
        name: 'Patent Attorney',
        description: 'Drafts clear technical claims.',
        systemPrompt: 'Write precise technical disclosures.',
      };
      const all = getAllPersonas([custom]);
      expect(all.length).toBe(BUILTIN_PERSONAS.length + 1);
      expect(getPersonaById('custom_1', [custom]).name).toBe('Patent Attorney');
      expect(getPersonaById('nonexistent_id', [custom]).id).toBe('balanced');
    });
  });

  describe('Unsent Draft Auto-Save', () => {
    beforeEach(() => {
      window.localStorage.clear();
    });

    it('saves, reloads, isolates per conversation, and clears drafts cleanly', () => {
      saveUnsentDraft(null, 'New chat half-typed prompt');
      saveUnsentDraft('conv_abc', 'Follow-up question draft');
      expect(loadUnsentDraft(null)).toBe('New chat half-typed prompt');
      expect(loadUnsentDraft('conv_abc')).toBe('Follow-up question draft');

      clearUnsentDraft('conv_abc');
      expect(loadUnsentDraft('conv_abc')).toBe('');
      expect(loadUnsentDraft(null)).toBe('New chat half-typed prompt');
    });
  });
});
