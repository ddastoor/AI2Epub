import { describe, expect, it, beforeAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';
import {
  createDefaultEpubSettings,
  generateAnthologyEpub,
  generateValidatedEpub,
} from '@/core/epub/epub-generator';
import { buildOfflineAppendixMarkdown } from '@/core/epub/book-polish';
import { extractPreviewPagesFromEpubBytes } from '@/ui/epub/EpubEinkPreview';
import { validateEpubBinary } from '@/core/epub/epub-validator';
import { readZipArchive } from '@/core/epub/zip-writer';
import type { ChatMessage, Conversation } from '@/core/types';

const EPUBCHECK_BIN =
  process.env.EPUBCHECK_BIN ||
  path.join(os.homedir(), '.local', 'bin', 'epubcheck');

function hasCommand(cmd: string): boolean {
  try {
    execFileSync('which', [cmd], { stdio: 'ignore' });
    return true;
  } catch {
    return fs.existsSync(cmd);
  }
}

function runEpubCheck(epubPath: string): { ok: boolean; output: string } {
  const bin = fs.existsSync(EPUBCHECK_BIN) ? EPUBCHECK_BIN : 'epubcheck';
  try {
    const out = execFileSync(bin, [epubPath], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30000,
    });
    return { ok: true, output: out };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      output: `${e.stdout ?? ''}\n${e.stderr ?? ''}\n${e.message ?? ''}`,
    };
  }
}

function makeRichTortureConversation(): {
  conversation: Conversation;
  messages: ChatMessage[];
} {
  const convId = 'conv_torture_001';
  const baseTs = Date.parse('2026-10-01T10:00:00.000Z');
  const conversation: Conversation = {
    id: convId,
    title: 'Distributed Systems, Quantum Math & Universal Ebooks',
    activeProviderId: 'gemini',
    activeModelId: 'gemini-3-pro-preview',
    messageCount: 8,
    createdAt: new Date(baseTs).toISOString(),
    updatedAt: new Date(baseTs + 3600_000).toISOString(),
  };

  const messages: ChatMessage[] = [
    {
      id: 'm1',
      conversationId: convId,
      sequenceIndex: 0,
      role: 'user',
      rawMarkdown: 'Compare **Raft** vs **Paxos** consensus algorithms with a comparison table and TypeScript pseudocode.',
      status: 'complete',
      createdAt: new Date(baseTs).toISOString(),
      updatedAt: new Date(baseTs).toISOString(),
    },
    {
      id: 'm2',
      conversationId: convId,
      sequenceIndex: 1,
      role: 'assistant',
      providerId: 'gemini',
      modelId: 'gemini-3-pro-preview',
      modelDisplayNameSnapshot: 'Gemini 3 Pro',
      accountLabelSnapshot: 'Gemini Key 1',
      thinkingConfigUsed: { kind: 'discrete_levels', level: 'high', label: 'High' },
      reasoningSummary: 'Structured comparison across leader election, log replication, and understandability.',
      rawMarkdown: [
        '## Consensus Comparison',
        '',
        'Raft decomposes consensus into **leader election**, **log replication**, and **safety**.',
        '',
        '| Dimension | Raft | Multi-Paxos |',
        '| --- | --- | --- |',
        '| Leader Model | Strong leader | Flexible proposer |',
        '| Log Holes | Never permitted | Permitted & filled |',
        '| Complexity | Pedagogically simpler | Requires careful engineering |',
        '',
        '### Leader Heartbeat Pseudocode',
        '',
        '```typescript',
        'export async function appendEntries(term: number, leaderId: string, entries: string[]): Promise<boolean> {',
        '  if (term < currentTerm) return false;',
        '  return entries.every((entry) => entry.length > 0 && leaderId.startsWith("node-"));',
        '}',
        '```',
        '',
        'Reference: [Raft Paper](https://raft.github.io/raft.pdf).',
      ].join('\n'),
      status: 'complete',
      createdAt: new Date(baseTs + 10_000).toISOString(),
      updatedAt: new Date(baseTs + 10_000).toISOString(),
    },
    {
      id: 'm3',
      conversationId: convId,
      sequenceIndex: 2,
      role: 'user',
      rawMarkdown: 'Now let\'s switch topics: derive the Gaussian integral and Schrödinger time-dependent equation with LaTeX math.',
      status: 'complete',
      createdAt: new Date(baseTs + 60_000).toISOString(),
      updatedAt: new Date(baseTs + 60_000).toISOString(),
    },
    {
      id: 'm4',
      conversationId: convId,
      sequenceIndex: 3,
      role: 'assistant',
      providerId: 'claude',
      modelId: 'claude-opus-4-6',
      modelDisplayNameSnapshot: 'Claude Opus 4.6',
      accountLabelSnapshot: 'Claude Personal',
      thinkingConfigUsed: { kind: 'adaptive_effort', enabled: true, effort: 'max', label: 'Adaptive · Max' },
      rawMarkdown: [
        '### Exact Analytical Identities',
        '',
        'For energy $E = mc^2$ and Planck constant $\\hbar$, the Gaussian integral evaluates to:',
        '',
        '$$\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}$$',
        '',
        'And the time-dependent Schrödinger equation is:',
        '',
        '$$i\\hbar \\frac{\\partial}{\\partial t} \\Psi(r, t) = \\hat{H} \\Psi(r, t)$$',
        '',
        'Note that prices like $25 and $100 remain ordinary prose without triggering math mode.',
      ].join('\n'),
      status: 'complete',
      createdAt: new Date(baseTs + 90_000).toISOString(),
      updatedAt: new Date(baseTs + 90_000).toISOString(),
    },
    {
      id: 'm5',
      conversationId: convId,
      sequenceIndex: 4,
      role: 'user',
      rawMarkdown: 'Switching topics: show an architecture Mermaid diagram and a wide 7-column benchmark matrix across e-readers.',
      status: 'complete',
      createdAt: new Date(baseTs + 180_000).toISOString(),
      updatedAt: new Date(baseTs + 180_000).toISOString(),
    },
    {
      id: 'm6',
      conversationId: convId,
      sequenceIndex: 5,
      role: 'assistant',
      providerId: 'openai',
      modelId: 'gpt-5',
      modelDisplayNameSnapshot: 'GPT-5',
      accountLabelSnapshot: 'OpenAI Main',
      thinkingConfigUsed: { kind: 'discrete_levels', level: 'high', label: 'High' },
      rawMarkdown: [
        '### Publishing Pipeline Diagram',
        '',
        '```mermaid',
        'flowchart LR',
        '  Chat[Persisted Chat] --> EPUB[EPUB 3.3 Compiler]',
        '  EPUB --> Kindle[Kindle Paperwhite]',
        '  EPUB --> Kobo[Kobo Clara & Libra]',
        '```',
        '',
        '### Wide Cross-Reader Matrix (Auto-Converted to Vertical Visual Block)',
        '',
        '| Device | Engine | EPUB 3 | Reflow | Night Mode | SVG Math | Cover PNG |',
        '| --- | --- | --- | --- | --- | --- | --- |',
        '| Kindle Paperwhite | KFX via Send-to-Kindle | Yes | Yes | Yes | Yes | Yes |',
        '| Kobo Clara BW | NetFront / WebKit | Yes | Yes | Yes | Yes | Yes |',
        '| Kobo Libra Colour | WebKit / Kepub | Yes | Yes | Yes | Yes | Yes |',
        '| Thorium Reader | Readium | Yes | Yes | Yes | Yes | Yes |',
      ].join('\n'),
      status: 'complete',
      createdAt: new Date(baseTs + 220_000).toISOString(),
      updatedAt: new Date(baseTs + 220_000).toISOString(),
    },
    {
      id: 'm7',
      conversationId: convId,
      sequenceIndex: 6,
      role: 'user',
      rawMarkdown: 'Give me an edge-case check with XML special characters: 5 < 10 & 20 > 15, quotes "alpha" & \'beta\'.',
      status: 'complete',
      createdAt: new Date(baseTs + 280_000).toISOString(),
      updatedAt: new Date(baseTs + 280_000).toISOString(),
    },
    {
      id: 'm8',
      conversationId: convId,
      sequenceIndex: 7,
      role: 'assistant',
      providerId: 'openrouter',
      modelId: 'openai/o3',
      modelDisplayNameSnapshot: 'OpenAI o3 (via OpenRouter)',
      thinkingConfigUsed: { kind: 'discrete_levels', level: 'medium', label: 'Medium' },
      rawMarkdown:
        'Confirmed XML escaping for `a < b && c > d` and raw HTML literals like <script>alert("escaped")</script> safely neutralized.',
      status: 'complete',
      createdAt: new Date(baseTs + 310_000).toISOString(),
      updatedAt: new Date(baseTs + 310_000).toISOString(),
    },
  ];

  return { conversation, messages };
}

describe('Universal EPUB 3 Standards Compliance & Cross-Reader Compatibility Suite', () => {
  let outDir: string;

  beforeAll(() => {
    outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai2epub-qa-'));
  });

  it('passes in-app validation, W3C EPUBCheck, and Calibre inspection across all 3 chapter modes', async () => {
    const { conversation, messages } = makeRichTortureConversation();

    for (const mode of ['continuous', 'qa_chapters', 'auto_logical'] as const) {
      const settings = {
        ...createDefaultEpubSettings(conversation, 'Dastoor Archive', 0),
        chapterMode: mode,
        editionName: `Mode-${mode}`,
        subtitle: 'Multi-Model Technical Reference',
        includeReasoningSummaries: mode === 'auto_logical',
      };

      const artifact = await generateValidatedEpub(conversation, messages, settings);
      expect(artifact.validation.valid).toBe(true);
      expect(artifact.validation.errors).toEqual([]);
      expect(artifact.validation.messageCountVerified).toBe(messages.length);

      // Verify ZIP OCF structure directly
      const entries = readZipArchive(artifact.epubBytes);
      expect(entries[0].path).toBe('mimetype');
      expect(entries[0].compressionMethod).toBe(0);
      expect(entries[0].extraFieldLength).toBe(0);
      expect(entries[0].localHeaderOffset).toBe(0);

      // Verify complex visual elements (math + mermaid diagram + 7-col wide table) generated standalone SVG assets
      const assetPaths = entries.map((e) => e.path);
      expect(assetPaths.some((p) => p.startsWith('OEBPS/images/math-'))).toBe(true);
      expect(assetPaths.some((p) => p.startsWith('OEBPS/images/diagram-'))).toBe(true);
      expect(assetPaths.some((p) => p.startsWith('OEBPS/images/table-'))).toBe(true);
      expect(assetPaths).toContain('OEBPS/images/cover.png');

      // Write EPUB and run official W3C EPUBCheck 5.x
      const epubFile = path.join(outDir, `torture-${mode}.epub`);
      fs.writeFileSync(epubFile, artifact.epubBytes);

      const checkRes = runEpubCheck(epubFile);
      expect(checkRes.ok, `EPUBCheck failed for mode=${mode}:\n${checkRes.output}`).toBe(true);
      expect(checkRes.output).not.toMatch(/\bERROR\(/);
      expect(checkRes.output).not.toMatch(/\bFATAL\(/);

      // Run Calibre CLI metadata inspection & cross-format conversion check (Kobo/Kindle pipeline)
      if (hasCommand('ebook-meta') && hasCommand('ebook-convert')) {
        const metaOut = execFileSync('ebook-meta', [epubFile], { encoding: 'utf8' });
        expect(metaOut).toContain('Distributed Systems, Quantum Math & Universal Ebooks');
        expect(metaOut).toContain('Dastoor Archive');

        const convertedOut = path.join(outDir, `calibre-converted-${mode}.epub`);
        execFileSync('ebook-convert', [epubFile, convertedOut], {
          stdio: 'pipe',
          timeout: 60000,
        });
        expect(fs.existsSync(convertedOut)).toBe(true);
        expect(fs.statSync(convertedOut).size).toBeGreaterThan(2000);
      }
    }
  });

  it('supports long conversations, multiple independent editions, re-exporting, and byte-for-byte snapshot immutability', async () => {
    const convId = 'conv_multi_edition';
    const baseTs = Date.parse('2026-08-15T12:00:00.000Z');
    const makeMessages = (count: number): ChatMessage[] =>
      Array.from({ length: count }, (_, idx) => ({
        id: `long_m_${idx}`,
        conversationId: convId,
        sequenceIndex: idx,
        role: idx % 2 === 0 ? 'user' : 'assistant',
        providerId: idx % 4 === 1 ? 'gemini' : 'claude',
        modelId: idx % 4 === 1 ? 'gemini-3-pro-preview' : 'claude-sonnet-4-6',
        modelDisplayNameSnapshot: idx % 4 === 1 ? 'Gemini 3 Pro' : 'Claude Sonnet 4.6',
        rawMarkdown:
          idx % 2 === 0
            ? `Question #${idx + 1}: Explain concept number ${idx + 1} in distributed storage.`
            : `Answer #${idx + 1}: Detailed explanation covering replication factor ${(idx % 5) + 1} and quorum guarantees.`,
        status: 'complete',
        createdAt: new Date(baseTs + idx * 30_000).toISOString(),
        updatedAt: new Date(baseTs + idx * 30_000).toISOString(),
      }));

    const conv50: Conversation = {
      id: convId,
      title: 'Long Architecture Monograph',
      activeProviderId: 'claude',
      activeModelId: 'claude-sonnet-4-6',
      messageCount: 50,
      createdAt: new Date(baseTs).toISOString(),
      updatedAt: new Date(baseTs + 50 * 30_000).toISOString(),
    };

    // Edition 1: 50 messages ("Original Discussion")
    const msgs50 = makeMessages(50);
    const ed1 = await generateValidatedEpub(conv50, msgs50, {
      ...createDefaultEpubSettings(conv50, 'Personal Archive', 0),
      editionName: 'Original Discussion',
      chapterMode: 'qa_chapters',
    });
    const ed1FrozenCopy = new Uint8Array(ed1.epubBytes);
    const ed1HashBefore = ed1.edition.fileSha256;
    expect(ed1.edition.messageCountSnapshot).toBe(50);

    // Add 20 more messages -> 70 messages total -> re-export Edition 2 ("Updated Discussion")
    const msgs70 = makeMessages(70);
    const conv70: Conversation = { ...conv50, messageCount: 70 };
    const ed2 = await generateValidatedEpub(conv70, msgs70, {
      ...createDefaultEpubSettings(conv70, 'Personal Archive', 1),
      editionName: 'Updated Discussion',
      chapterMode: 'auto_logical',
      fontSizeScale: 1.15,
      coverTemplate: 'midnight_slate',
    });
    expect(ed2.edition.messageCountSnapshot).toBe(70);
    expect(ed2.edition.fileSha256).not.toBe(ed1HashBefore);

    // Verify Edition 1 bytes are 100% byte-for-byte unchanged
    expect(Buffer.compare(Buffer.from(ed1.epubBytes), Buffer.from(ed1FrozenCopy))).toBe(0);

    // Both Edition 1 and Edition 2 must pass W3C EPUBCheck independently
    const ed1Path = path.join(outDir, 'edition-1-50msgs.epub');
    const ed2Path = path.join(outDir, 'edition-2-70msgs.epub');
    fs.writeFileSync(ed1Path, ed1.epubBytes);
    fs.writeFileSync(ed2Path, ed2.epubBytes);

    expect(runEpubCheck(ed1Path).ok).toBe(true);
    expect(runEpubCheck(ed2Path).ok).toBe(true);
    expect(validateEpubBinary(ed1.epubBytes, { expectedMessageIds: msgs50.map((m) => m.id) }).valid).toBe(true);
    expect(validateEpubBinary(ed2.epubBytes, { expectedMessageIds: msgs70.map((m) => m.id) }).valid).toBe(true);
  });

  it('renders cleanly across independent headless engines (Reflowable XHTML E-Ink Portrait/Landscape + Dark Mode + epub.js)', async () => {
    const { conversation, messages } = makeRichTortureConversation();
    const artifact = await generateValidatedEpub(conversation, messages, {
      ...createDefaultEpubSettings(conversation, 'Reader QA', 0),
      chapterMode: 'qa_chapters',
    });

    const entries = readZipArchive(artifact.epubBytes);
    const byPath = new Map(entries.map((e) => [e.path, e]));
    const dec = new TextDecoder('utf-8');

    const browser = await chromium.launch({ headless: true });
    try {
      // Engine 1: Direct E-Ink Viewport Reflow & Dark Mode Audit (Kindle Paperwhite / Kobo Clara 600x800 & Landscape 800x600)
      const page = await browser.newPage({ viewport: { width: 600, height: 800 } });
      await page.route('https://epub-local.test/**', (route) => {
        const rel = route.request().url().replace('https://epub-local.test/', '');
        const entry = byPath.get(rel);
        if (!entry) {
          return route.fulfill({ status: 404, body: 'Not Found' });
        }
        const ct = rel.endsWith('.xhtml')
          ? 'application/xhtml+xml; charset=utf-8'
          : rel.endsWith('.css')
            ? 'text/css; charset=utf-8'
            : rel.endsWith('.svg')
              ? 'image/svg+xml'
              : rel.endsWith('.png')
                ? 'image/png'
                : 'application/octet-stream';
        return route.fulfill({ status: 200, contentType: ct, body: Buffer.from(entry.data) });
      });

      // Verify cover page loads PNG cover cleanly
      await page.goto('https://epub-local.test/OEBPS/cover.xhtml', { waitUntil: 'networkidle' });
      const coverDims = await page.evaluate(() => {
        const img = document.querySelector('img') as HTMLImageElement | null;
        return img ? { complete: img.complete, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight } : null;
      });
      expect(coverDims?.complete).toBe(true);
      expect(coverDims?.naturalWidth).toBeGreaterThan(100);

      // Verify every chapter XHTML renders with zero broken images & zero horizontal overflow in both portrait & landscape
      const chapterPaths = entries
        .filter((e) => e.path.startsWith('OEBPS/chapters/') && e.path.endsWith('.xhtml'))
        .map((e) => e.path);
      expect(chapterPaths.length).toBeGreaterThanOrEqual(4);

      for (const chPath of chapterPaths) {
        for (const vp of [
          { width: 600, height: 800 },
          { width: 800, height: 600 },
        ]) {
          await page.setViewportSize(vp);
          await page.goto(`https://epub-local.test/${chPath}`, { waitUntil: 'networkidle' });

          // Simulate reader Dark Mode + User Font Scaling (140%) to verify styles respect reader controls
          const audit = await page.evaluate(() => {
            document.documentElement.style.backgroundColor = '#111111';
            document.documentElement.style.color = '#f5f5f5';
            document.documentElement.style.fontSize = '140%';
            const imgs = Array.from(document.querySelectorAll('img')).map((img) => ({
              src: img.getAttribute('src'),
              ok: img.complete && img.naturalWidth > 0,
            }));
            const overflowPx = document.documentElement.scrollWidth - document.documentElement.clientWidth;
            return { imgs, overflowPx, textLen: (document.body.textContent || '').trim().length };
          });

          expect(audit.textLen).toBeGreaterThan(20);
          expect(audit.overflowPx).toBeLessThanOrEqual(4);
          for (const img of audit.imgs) {
            expect(img.ok, `Broken image ${img.src} in ${chPath}`).toBe(true);
          }
        }
      }

      // Engine 2: epub.js (Readium-style JS EPUB 3 pagination & TOC engine)
      const jszipBundlePath = path.resolve(process.cwd(), 'node_modules/jszip/dist/jszip.min.js');
      const epubJsBundlePath = path.resolve(process.cwd(), 'node_modules/epubjs/dist/epub.min.js');
      if (fs.existsSync(epubJsBundlePath) && fs.existsSync(jszipBundlePath)) {
        const epubPage = await browser.newPage({ viewport: { width: 700, height: 900 } });
        await epubPage.setContent('<!doctype html><html><body><div id="viewer" style="width:650px;height:820px;"></div></body></html>');
        await epubPage.addScriptTag({ path: jszipBundlePath });
        await epubPage.addScriptTag({ path: epubJsBundlePath });
        const base64Epub = Buffer.from(artifact.epubBytes).toString('base64');

        const epubJsReport = await epubPage.evaluate(async (b64: string) => {
          const binary = atob(b64);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const ePubFn = (window as any).ePub;
          const book = ePubFn(bytes.buffer);
          await book.ready;
          const nav = await book.loaded.navigation;
          const meta = await book.loaded.metadata;
          const spineItems = book.spine?.spineItems?.length ?? 0;
          return {
            title: meta?.title || '',
            creator: meta?.creator || '',
            tocCount: nav?.toc?.length ?? 0,
            spineItems,
          };
        }, base64Epub);

        expect(epubJsReport.title).toContain('Distributed Systems');
        expect(epubJsReport.creator).toBe('Reader QA');
        expect(epubJsReport.tocCount).toBeGreaterThanOrEqual(5);
        expect(epubJsReport.spineItems).toBeGreaterThanOrEqual(6);
        await epubPage.close();
      }

      // Verify nav.xhtml TOC contains readable chapter links
      const navText = dec.decode(byPath.get('OEBPS/nav.xhtml')!.data);
      expect(navText).toContain('epub:type="toc"');
      expect(navText).toContain('chapters/chapter-001.xhtml');
      await page.close();
    } finally {
      await browser.close();
    }
  });

  it('produces strictly valid XML/XHTML for horizontal rules (---), hard line breaks (<br />), AI links, images, and nested math', async () => {
    const convId = 'conv_jung_hr_regression';
    const ts = '2026-12-20T07:50:00.000Z';
    const conversation: Conversation = {
      id: convId,
      title: "whats jung's archetypal model ?",
      activeProviderId: 'gemini',
      activeModelId: 'gemini-3-flash-preview',
      messageCount: 4,
      createdAt: ts,
      updatedAt: ts,
    };

    const messages: ChatMessage[] = [
      {
        id: 'j1',
        conversationId: convId,
        sequenceIndex: 0,
        role: 'user',
        rawMarkdown: "What's Jung's archetypal model?",
        status: 'complete',
        createdAt: ts,
        updatedAt: ts,
      },
      {
        id: 'j2',
        conversationId: convId,
        sequenceIndex: 1,
        role: 'assistant',
        providerId: 'gemini',
        modelId: 'gemini-3-flash-preview',
        rawMarkdown: [
          "Carl Jung's **archetypal model** describes universal patterns in the collective unconscious.",
          '',
          '---',
          '',
          '### Core Archetypes',
          '1. **The Persona** — the social mask.  ',
          '   Second line after hard break\\',
          '   Third line after backslash break.',
          '2. **The Shadow** — repressed instincts.',
          '3. **The Anima / Animus** — contra-sexual inner image.',
          '4. **The Self** — unified psyche.',
          '',
          '***',
          '',
          'See [Carl Jung on Wikipedia](https://en.wikipedia.org/wiki/Carl_Jung), [Local Ref](./notes.md), and [Missing Section](#unknown-anchor).',
          '',
          '![Archetype Diagram](https://example.com/archetype.png) and ![Local Missing](missing.png)',
          '',
          '> Key equation inside quote: $$\\Psi_{self} = \\text{Ego} + \\text{Shadow}$$',
          '',
          'Entities check: &mdash; &rarr; &nbsp; &unknownEntity; and raw HTML <hr> <br> <b>escaped</b>.',
        ].join('\n'),
        status: 'complete',
        createdAt: ts,
        updatedAt: ts,
      },
      {
        id: 'j3',
        conversationId: convId,
        sequenceIndex: 2,
        role: 'user',
        rawMarkdown: 'How does individuation relate to the Shadow?',
        status: 'complete',
        createdAt: ts,
        updatedAt: ts,
      },
      {
        id: 'j4',
        conversationId: convId,
        sequenceIndex: 3,
        role: 'assistant',
        providerId: 'gemini',
        modelId: 'gemini-3-flash-preview',
        rawMarkdown: [
          'Individuation is the lifelong integration of conscious and unconscious aspects.',
          '',
          '___',
          '',
          '- Confronting the Persona  ',
          '- Integrating the Shadow',
          '- Realizing the Self',
        ].join('\n'),
        status: 'complete',
        createdAt: ts,
        updatedAt: ts,
      },
    ];

    const artifact = await generateValidatedEpub(conversation, messages, {
      ...createDefaultEpubSettings(conversation, 'Personal Knowledge Archive', 0),
      chapterMode: 'qa_chapters',
    });

    expect(artifact.validation.valid).toBe(true);
    expect(artifact.validation.errors).toEqual([]);
    expect(artifact.validation.messageCountVerified).toBe(4);

    // Verify no malformed `<hr / />` or `<br / />` exists anywhere in generated XHTML
    const entries = readZipArchive(artifact.epubBytes);
    const dec = new TextDecoder('utf-8');
    const chapter1 = dec.decode(entries.find((e) => e.path === 'OEBPS/chapters/chapter-001.xhtml')!.data);
    const chapter2 = dec.decode(entries.find((e) => e.path === 'OEBPS/chapters/chapter-002.xhtml')!.data);
    expect(chapter1).toContain('<hr />');
    expect(chapter1).toContain('<br />');
    expect(chapter1).not.toContain('<hr / />');
    expect(chapter1).not.toContain('<br / />');
    expect(chapter2).toContain('<hr />');
    expect(chapter2).not.toContain('<hr / />');

    // Verify with real Chromium DOMParser('application/xml') (exact same parser that caught the bug!)
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      const xmlErrors = await page.evaluate((docs: Array<{ path: string; text: string }>) => {
        const parser = new DOMParser();
        const errs: string[] = [];
        for (const d of docs) {
          const parsed = parser.parseFromString(d.text, 'application/xml');
          const pe = parsed.getElementsByTagName('parsererror')[0];
          if (pe) errs.push(`${d.path}: ${pe.textContent}`);
        }
        return errs;
      }, entries.filter((e) => /\.(xhtml|xml|opf|ncx|svg)$/i.test(e.path)).map((e) => ({ path: e.path, text: dec.decode(e.data) })));
      expect(xmlErrors).toEqual([]);
      await page.close();
    } finally {
      await browser.close();
    }

    // Verify with official W3C EPUBCheck 5.4.0 (0 errors, 0 warnings)
    const epubFile = path.join(outDir, 'jung-hr-regression.epub');
    fs.writeFileSync(epubFile, artifact.epubBytes);
    const checkRes = runEpubCheck(epubFile);
    expect(checkRes.ok, `EPUBCheck failed:\n${checkRes.output}`).toBe(true);
    expect(checkRes.output).not.toMatch(/\bERROR\(/);
    expect(checkRes.output).not.toMatch(/\bWARNING\(/);
  });

  it('survives a brutal real-world AI Markdown stress test (bash $ vars in code, nested 4-backtick fences, unclosed EOF fence, wide table with $, broken LaTeX, Unicode, blank title/author)', async () => {
    const convId = 'conv_brutal_stress';
    const ts = '2026-12-20T08:10:00.000Z';
    const conversation: Conversation = {
      id: convId,
      title: 'Stress Test: Bash, Nested Fences, Broken TeX & Unicode',
      activeProviderId: 'claude',
      activeModelId: 'claude-sonnet-4-6',
      messageCount: 4,
      createdAt: ts,
      updatedAt: ts,
    };

    const messages: ChatMessage[] = [
      {
        id: 's1',
        conversationId: convId,
        sequenceIndex: 0,
        role: 'user',
        rawMarkdown: 'Show bash `$HOME` and `$PATH` variables, nested code blocks, wide tables with math, broken LaTeX, and an interrupted stream.',
        status: 'complete',
        createdAt: ts,
        updatedAt: ts,
      },
      {
        id: 's2',
        conversationId: convId,
        sequenceIndex: 1,
        role: 'assistant',
        providerId: 'claude',
        modelId: 'claude-sonnet-4-6',
        rawMarkdown: [
          'Inline code with dollar signs: use `$HOME` and `$PATH` and ``echo `$USER` $1 $2`` in shell scripts.',
          '',
          '---',
          '',
          '```bash title="deploy.sh" lineNumbers',
          'export USER_DIR="$HOME/app"',
          'echo "Total cost: $100 and $USER_DIR and JS patterns: $& $` $\' $$"',
          '```',
          '',
          'Nested 4-backtick markdown block containing a 3-backtick fence:',
          '',
          '````markdown',
          '```python',
          'price = "$42"  # must not trigger math',
          '```',
          '````',
          '',
          'Indented code fence inside a bullet list:',
          '',
          '- Step 1: Run script:',
          '  ```sh',
          '  echo $FOO $BAR',
          '  ```',
          '- Step 2: Check Unicode & RTL: 日本語 · हिन्दी · العربية · Café · ∑∫→',
          '',
          'Wide 6-column table containing inline code `$HOME` and inline math `$x^2$`:',
          '',
          '| Env | Path | Formula | Status | Latency | Notes |',
          '| :--- | :--- | :---: | :---: | ---: | :--- |',
          '| Prod | `$HOME/bin` | $x^2 + y^2$ | OK | 12ms | Healthy |',
          '| Dev | `$PATH` | $a + b$ | OK | 4ms | Local |',
          '',
          'Malformed LaTeX must fall back gracefully without failing XML/EPUBCheck:',
          '',
          '$$\\completelyInvalidMacro{\\broken$$',
        ].join('\n'),
        status: 'complete',
        createdAt: ts,
        updatedAt: ts,
      },
      {
        id: 's3',
        conversationId: convId,
        sequenceIndex: 2,
        role: 'user',
        rawMarkdown: 'Start a long python script (simulate user clicking Stop mid-fence).',
        status: 'complete',
        createdAt: ts,
        updatedAt: ts,
      },
      {
        id: 's4',
        conversationId: convId,
        sequenceIndex: 3,
        role: 'assistant',
        providerId: 'openai',
        modelId: 'gpt-5',
        rawMarkdown: 'Here is the partial response before Stop:\n\n```python\ndef compute():\n    a = "$10"\n    b = "$20"\n    return a + b',
        status: 'interrupted',
        createdAt: ts,
        updatedAt: ts,
      },
    ];

    // Intentionally pass blank whitespace bookTitle, author, editionName, and bad language to test safe fallbacks!
    const artifact = await generateValidatedEpub(conversation, messages, {
      ...createDefaultEpubSettings(conversation, '', 0),
      bookTitle: '   ',
      author: '   ',
      editionName: '  ',
      language: 'invalid language!!',
      chapterMode: 'continuous',
    });

    expect(artifact.validation.valid).toBe(true);
    expect(artifact.validation.errors).toEqual([]);
    expect(artifact.validation.messageCountVerified).toBe(4);

    const entries = readZipArchive(artifact.epubBytes);
    const dec = new TextDecoder('utf-8');
    const chapter1 = dec.decode(entries.find((e) => e.path === 'OEBPS/chapters/chapter-001.xhtml')!.data);

    // Inline code `$HOME` and `$PATH` must remain literal <code> text, NEVER converted into math SVGs!
    expect(chapter1).toContain('<code>$HOME</code>');
    expect(chapter1).toContain('<code>$PATH</code>');
    expect(chapter1).not.toContain('AI2EPUBRAWMASK');
    expect(chapter1).not.toContain('AI2EPUBPLACEHOLDER');
    expect(chapter1).not.toContain('AI2EPUBCODEFENCE');

    // Wide table SVG must contain readable text (`$HOME`) and ZERO raw placeholder tokens!
    const tableSvgEntry = entries.find((e) => e.path.startsWith('OEBPS/images/table-'));
    expect(tableSvgEntry).toBeDefined();
    const tableSvgText = dec.decode(tableSvgEntry!.data);
    expect(tableSvgText).toContain('$HOME/bin');
    expect(tableSvgText).not.toContain('AI2EPUBPLACEHOLDER');
    expect(tableSvgText).not.toContain('AI2EPUBRAWMASK');

    // Validate EVERY XML/XHTML/OPF/NCX/SVG document inside real Chromium DOMParser('application/xml')
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      const xmlErrors = await page.evaluate((docs: Array<{ path: string; text: string }>) => {
        const parser = new DOMParser();
        const errs: string[] = [];
        for (const d of docs) {
          const parsed = parser.parseFromString(d.text, 'application/xml');
          const pe = parsed.getElementsByTagName('parsererror')[0];
          if (pe) errs.push(`${d.path}: ${pe.textContent}`);
        }
        return errs;
      }, entries.filter((e) => /\.(xhtml|xml|opf|ncx|svg)$/i.test(e.path)).map((e) => ({ path: e.path, text: dec.decode(e.data) })));
      expect(xmlErrors).toEqual([]);
      await page.close();
    } finally {
      await browser.close();
    }

    // Validate with official W3C EPUBCheck 5.4.0 (0 errors, 0 warnings)
    const epubFile = path.join(outDir, 'brutal-stress.epub');
    fs.writeFileSync(epubFile, artifact.epubBytes);
    const checkRes = runEpubCheck(epubFile);
    expect(checkRes.ok, `EPUBCheck failed:\n${checkRes.output}`).toBe(true);
    expect(checkRes.output).not.toMatch(/\bERROR\(/);
    expect(checkRes.output).not.toMatch(/\bWARNING\(/);
  });

  it('validates v2.1.0 Pro features (Book Polish, Starred Curation, Key Takeaways Appendix & Multi-Conversation Anthology EPUB) with W3C EPUBCheck', async () => {
    const ts = '2026-12-20T11:30:00.000Z';
    const convA: Conversation = {
      id: 'anth_a',
      title: 'SSH Tunnelling Field Guide',
      activeProviderId: 'gemini',
      activeModelId: 'gemini-3-flash-preview',
      messageCount: 3,
      createdAt: ts,
      updatedAt: ts,
    };
    const msgsA: ChatMessage[] = [
      {
        id: 'aa1',
        conversationId: convA.id,
        sequenceIndex: 0,
        role: 'user',
        rawMarkdown: 'Explain local SSH port forwarding.',
        status: 'complete',
        createdAt: ts,
        updatedAt: ts,
      },
      {
        id: 'aa2',
        conversationId: convA.id,
        sequenceIndex: 1,
        role: 'assistant',
        providerId: 'gemini',
        modelId: 'gemini-3-flash-preview',
        isStarred: true,
        rawMarkdown: [
          'Sure! Here is a clear breakdown of SSH port forwarding:',
          '',
          '## Local Forwarding',
          '',
          '- **Local Tunnel**: Binds a local port and forwards traffic securely through the SSH bastion.',
          '',
          'Let me know if you would like more examples!',
        ].join('\n'),
        status: 'complete',
        createdAt: ts,
        updatedAt: ts,
      },
      {
        id: 'aa3',
        conversationId: convA.id,
        sequenceIndex: 2,
        role: 'assistant',
        providerId: 'gemini',
        modelId: 'gemini-3-flash-preview',
        rawMarkdown: '',
        status: 'error',
        errorDetails: 'Simulated timeout',
        createdAt: ts,
        updatedAt: ts,
      },
    ];

    const convB: Conversation = {
      id: 'anth_b',
      title: 'Zero-Trust WireGuard Mesh',
      activeProviderId: 'claude',
      activeModelId: 'claude-sonnet-4-6',
      messageCount: 2,
      createdAt: ts,
      updatedAt: ts,
    };
    const msgsB: ChatMessage[] = [
      {
        id: 'bb1',
        conversationId: convB.id,
        sequenceIndex: 0,
        role: 'user',
        rawMarkdown: 'How does WireGuard simplify VPN routing?',
        status: 'complete',
        createdAt: ts,
        updatedAt: ts,
      },
      {
        id: 'bb2',
        conversationId: convB.id,
        sequenceIndex: 1,
        role: 'assistant',
        providerId: 'claude',
        modelId: 'claude-sonnet-4-6',
        rawMarkdown: [
          'Of course! Below is a concise overview:',
          '',
          '## Cryptokey Routing',
          '',
          '- **Cryptokey Routing**: Associates each peer public key directly with allowed IP subnets.',
          '',
          'Feel free to ask if you have any further questions!',
        ].join('\n'),
        status: 'complete',
        createdAt: ts,
        updatedAt: ts,
      },
    ];

    // 1. Test Single-Conversation Starred Only + Book Polish + Appendix
    const appendixMd = buildOfflineAppendixMarkdown('SSH Field Guide', msgsA);
    const starredArtifact = await generateValidatedEpub(convA, msgsA, {
      ...createDefaultEpubSettings(convA, 'Pro QA', 0),
      starredOnly: true,
      bookPolishMode: true,
      includeAiAppendix: true,
      aiAppendixMarkdown: appendixMd,
    });
    expect(starredArtifact.validation.valid).toBe(true);
    expect(starredArtifact.edition.messageCountSnapshot).toBe(2); // paired question + starred reply; error skipped!
    const starredEntries = readZipArchive(starredArtifact.epubBytes);
    const dec = new TextDecoder('utf-8');
    const ch1 = dec.decode(starredEntries.find((e) => e.path === 'OEBPS/chapters/chapter-001.xhtml')!.data);
    expect(ch1).not.toContain('Sure! Here is');
    expect(ch1).not.toContain('Let me know if');
    expect(ch1).toContain('Local Forwarding');
    const appendixEntry = starredEntries.find((e) => e.path === 'OEBPS/chapters/appendix.xhtml');
    expect(appendixEntry).toBeDefined();
    expect(dec.decode(appendixEntry!.data)).toContain('Local Tunnel');

    const starredPath = path.join(outDir, 'pro-starred-polish-appendix.epub');
    fs.writeFileSync(starredPath, starredArtifact.epubBytes);
    const starredCheck = runEpubCheck(starredPath);
    expect(starredCheck.ok, `EPUBCheck failed on Pro EPUB:\n${starredCheck.output}`).toBe(true);
    expect(starredCheck.output).not.toMatch(/\bERROR\(/);
    expect(starredCheck.output).not.toMatch(/\bWARNING\(/);

    // 2. Test Multi-Conversation Anthology / Omnibus EPUB + Appendix + Preview Unpacker
    const anthAppendix = buildOfflineAppendixMarkdown('Networking Omnibus', [...msgsA, ...msgsB]);
    const anthology = await generateAnthologyEpub(
      [
        { conversation: convA, messages: msgsA },
        { conversation: convB, messages: msgsB },
      ],
      {
        ...createDefaultEpubSettings(convA, 'Pro QA', 0),
        bookTitle: 'Networking Omnibus',
        editionName: 'Volume 1',
        bookPolishMode: true,
        includeAiAppendix: true,
        aiAppendixMarkdown: anthAppendix,
      },
    );
    expect(anthology.validation.valid).toBe(true);
    expect(anthology.edition.isAnthology).toBe(true);
    expect(anthology.edition.sourceConversationIds).toEqual(['anth_a', 'anth_b']);
    expect(anthology.edition.chapterCount).toBe(3); // Part 1 + Part 2 + Appendix
    expect(anthology.edition.messageCountSnapshot).toBe(4); // errored aa3 skipped cleanly

    const anthPath = path.join(outDir, 'pro-anthology-omnibus.epub');
    fs.writeFileSync(anthPath, anthology.epubBytes);
    const anthCheck = runEpubCheck(anthPath);
    expect(anthCheck.ok, `EPUBCheck failed on Anthology EPUB:\n${anthCheck.output}`).toBe(true);
    expect(anthCheck.output).not.toMatch(/\bERROR\(/);
    expect(anthCheck.output).not.toMatch(/\bWARNING\(/);

    // Verify Interactive E-Ink Preview unpacker extracts every section cleanly from real saved EPUB binary
    const unpackedPages = extractPreviewPagesFromEpubBytes(anthology.epubBytes);
    expect(unpackedPages.length).toBeGreaterThanOrEqual(5);
    expect(unpackedPages.some((p) => p.title.includes('SSH Tunnelling Field Guide'))).toBe(true);
    expect(unpackedPages.some((p) => p.title.includes('Zero-Trust WireGuard Mesh'))).toBe(true);
    expect(unpackedPages.some((p) => p.title.includes('Appendix'))).toBe(true);
  });

  it('embeds real multimodal image attachments into OEBPS/images/ and passes W3C EPUBCheck with 0 errors', async () => {
    const tinyPngB64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
    const ts = '2026-12-20T12:00:00.000Z';
    const conv: Conversation = {
      id: 'conv_multimodal_epub',
      title: 'Visual Architecture Review',
      activeProviderId: 'gemini',
      activeModelId: 'gemini-3-flash-preview',
      messageCount: 2,
      createdAt: ts,
      updatedAt: ts,
    };
    const msgs: ChatMessage[] = [
      {
        id: 'mm1',
        conversationId: conv.id,
        sequenceIndex: 0,
        role: 'user',
        rawMarkdown: 'Review the attached system sketch and specification notes.',
        attachments: [
          {
            id: 'att_img_1',
            kind: 'image',
            name: 'system-sketch.png',
            mimeType: 'image/png',
            dataUrl: `data:image/png;base64,${tinyPngB64}`,
            sizeBytes: 68,
          },
          {
            id: 'att_pdf_1',
            kind: 'pdf_text',
            name: 'spec-notes.pdf',
            mimeType: 'application/pdf',
            extractedText: 'Extracted PDF specification text.',
            sizeBytes: 512,
          },
        ],
        status: 'complete',
        createdAt: ts,
        updatedAt: ts,
      },
      {
        id: 'mm2',
        conversationId: conv.id,
        sequenceIndex: 1,
        role: 'assistant',
        providerId: 'gemini',
        modelId: 'gemini-3-flash-preview',
        rawMarkdown: 'The attached sketch cleanly separates ingestion and storage layers.',
        status: 'complete',
        createdAt: ts,
        updatedAt: ts,
      },
    ];

    const artifact = await generateValidatedEpub(conv, msgs, {
      ...createDefaultEpubSettings(conv, 'Multimodal QA', 0),
      chapterMode: 'continuous',
    });
    expect(artifact.validation.valid).toBe(true);
    const entries = readZipArchive(artifact.epubBytes);
    expect(entries.some((e) => e.path === 'OEBPS/images/attach-001.png')).toBe(true);
    const ch1 = new TextDecoder('utf-8').decode(
      entries.find((e) => e.path === 'OEBPS/chapters/chapter-001.xhtml')!.data,
    );
    expect(ch1).toContain('../images/attach-001.png');
    expect(ch1).toContain('Attached PDF: spec-notes.pdf');

    const mmPath = path.join(outDir, 'multimodal-attachments.epub');
    fs.writeFileSync(mmPath, artifact.epubBytes);
    const check = runEpubCheck(mmPath);
    expect(check.ok, `EPUBCheck failed on multimodal EPUB:\n${check.output}`).toBe(true);
    expect(check.output).not.toMatch(/\bERROR\(/);
    expect(check.output).not.toMatch(/\bWARNING\(/);
  });
});
