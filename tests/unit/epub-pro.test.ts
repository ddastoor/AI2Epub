import { describe, it, expect } from 'vitest';
import {
  buildOfflineAppendixMarkdown,
  curateMessagesForEpub,
  polishAssistantMarkdownForBook,
} from '@/core/epub/book-polish';
import { createDefaultEpubSettings } from '@/core/epub/epub-generator';
import { scopeEpubPreviewHtml } from '@/ui/epub/EpubEinkPreview';
import type { ChatMessage, Conversation } from '@/core/types';

function makeMsg(overrides: Partial<ChatMessage> & { id: string; sequenceIndex: number }): ChatMessage {
  return {
    conversationId: 'c1',
    role: 'assistant',
    rawMarkdown: 'Default body text.',
    status: 'complete',
    createdAt: '2026-12-20T10:00:00.000Z',
    updatedAt: '2026-12-20T10:00:00.000Z',
    ...overrides,
  };
}

describe('Ebook Publishing Pro Suite Helpers (v2.1.0)', () => {
  describe('polishAssistantMarkdownForBook', () => {
    it('strips chatty AI openers and closers non-destructively while keeping headings, prose, and code intact', () => {
      const raw = [
        'Sure! Here is a detailed breakdown of SSH local port forwarding:',
        '',
        '## Local Port Forwarding',
        '',
        'SSH tunnels encapsulate arbitrary TCP traffic inside an encrypted session.',
        '',
        '```bash',
        'ssh -L 8080:localhost:80 user@host',
        '```',
        '',
        'Let me know if you would like me to dive deeper into reverse tunnels!',
      ].join('\n');

      const polished = polishAssistantMarkdownForBook(raw);
      expect(polished).not.toContain('Sure! Here is');
      expect(polished).not.toContain('Let me know if');
      expect(polished).toContain('## Local Port Forwarding');
      expect(polished).toContain('ssh -L 8080:localhost:80 user@host');
    });

    it('never strips away a short single-paragraph answer or substantive technical opening', () => {
      const short = 'Sure! The command is `ssh -N -L 5432:db:5432 bastion`.';
      expect(polishAssistantMarkdownForBook(short)).toBe(short);

      const substantive = '## Overview\n\nTCP congestion control prevents network collapse.';
      expect(polishAssistantMarkdownForBook(substantive)).toBe(substantive);
    });
  });

  describe('curateMessagesForEpub', () => {
    const msgs: ChatMessage[] = [
      makeMsg({ id: 'u1', sequenceIndex: 0, role: 'user', rawMarkdown: 'Q1' }),
      makeMsg({ id: 'a1', sequenceIndex: 1, role: 'assistant', rawMarkdown: 'A1', isStarred: true }),
      makeMsg({ id: 'u2', sequenceIndex: 2, role: 'user', rawMarkdown: 'Q2' }),
      makeMsg({ id: 'a2', sequenceIndex: 3, role: 'assistant', rawMarkdown: '', status: 'error' }),
      makeMsg({ id: 'u3', sequenceIndex: 4, role: 'user', rawMarkdown: 'Q3' }),
      makeMsg({ id: 'a3', sequenceIndex: 5, role: 'assistant', rawMarkdown: 'A3' }),
    ];

    it('filters Starred Highlights Only while retaining paired question when includeUserQuestions is true', () => {
      const curated = curateMessagesForEpub(msgs, {
        starredOnly: true,
        includeUserQuestions: true,
      });
      expect(curated.map((m) => m.id)).toEqual(['u1', 'a1']);
    });

    it('skips errored/empty turns when bookPolishMode or skipErroredTurns is enabled', () => {
      const curated = curateMessagesForEpub(msgs, {
        skipErroredTurns: true,
        includeUserQuestions: true,
      });
      expect(curated.map((m) => m.id)).toEqual(['u1', 'a1', 'u2', 'u3', 'a3']);
    });

    it('honors explicit includedMessageIds subset in chronological order', () => {
      const curated = curateMessagesForEpub(msgs, {
        includedMessageIds: ['a3', 'u1'],
        includeUserQuestions: true,
      });
      expect(curated.map((m) => m.id)).toEqual(['u1', 'a3']);
    });
  });

  describe('buildOfflineAppendixMarkdown', () => {
    it('extracts headings, starred highlights, and bolded glossary terms cleanly', () => {
      const msgs: ChatMessage[] = [
        makeMsg({
          id: 'a1',
          sequenceIndex: 0,
          role: 'assistant',
          isStarred: true,
          rawMarkdown: [
            '## Consensus Fundamentals',
            '',
            'Distributed state machines replicate logs across independent nodes.',
            '',
            '- **Quorum**: A strict majority of nodes required to commit a log entry safely.',
            '- **Term**: Monotonically increasing logical clock used by Raft to detect stale leaders.',
          ].join('\n'),
        }),
      ];

      const md = buildOfflineAppendixMarkdown('Distributed Consensus', msgs);
      expect(md).toContain('## Key Topics Covered');
      expect(md).toContain('Consensus Fundamentals');
      expect(md).toContain('## Starred Highlights');
      expect(md).toContain('## Key Concepts & Glossary');
      expect(md).toContain('**Quorum**:');
      expect(md).toContain('**Term**:');
    });
  });

  describe('createDefaultEpubSettings remembered preferences', () => {
    it('pre-fills author, cover, font, and bookPolishMode from remembered defaults while refreshing bookTitle & editionName', () => {
      const conv: Conversation = {
        id: 'c_new',
        title: 'Fresh Discussion',
        activeProviderId: 'gemini',
        activeModelId: 'gemini-3-flash-preview',
        messageCount: 4,
        createdAt: '2026-12-20T10:00:00.000Z',
        updatedAt: '2026-12-20T10:00:00.000Z',
      };

      const settings = createDefaultEpubSettings(conv, 'Fallback Author', 2, {
        author: 'Dastoor Press',
        coverTemplate: 'botanical_ink',
        fontFamily: 'serif',
        fontSizeScale: 1.15,
        bookPolishMode: true,
        chapterMode: 'continuous',
      });

      expect(settings.bookTitle).toBe('Fresh Discussion');
      expect(settings.editionName).toBe('Edition 3');
      expect(settings.author).toBe('Dastoor Press');
      expect(settings.coverTemplate).toBe('botanical_ink');
      expect(settings.fontFamily).toBe('serif');
      expect(settings.fontSizeScale).toBe(1.15);
      expect(settings.bookPolishMode).toBe(true);
      expect(settings.chapterMode).toBe('continuous');
    });
  });

  describe('scopeEpubPreviewHtml', () => {
    it('scopes body/html/element selectors under .epub-eink-page so host layout is never affected', () => {
      const raw = '<style>body { font-size: 1.2em; } h1, p { margin: 0; }</style><h1>Hello</h1>';
      const scoped = scopeEpubPreviewHtml(raw);
      expect(scoped).toContain('.epub-eink-page {');
      expect(scoped).toContain('.epub-eink-page h1, .epub-eink-page p {');
      expect(scoped).not.toMatch(/(^|\s)body\s*\{/);
    });
  });
});
