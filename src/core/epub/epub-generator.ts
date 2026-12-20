import type {
  ChatMessage,
  Conversation,
  EpubEdition,
  EpubExportSettings,
  EpubValidationSummary,
} from '@/core/types';
import { PROVIDERS } from '@/core/models/capability-registry';
import { formatThinkingSelectionShort } from '@/core/models/capability-registry';
import { sha256Hex } from '@/core/utils/crypto';
import { createId } from '@/core/utils/ids';
import {
  organizeConversationIntoChapters,
  type OrganizedChapter,
} from '@/core/epub/chapter-organizer';
import {
  curateMessagesForEpub,
  polishAssistantMarkdownForBook,
} from '@/core/epub/book-polish';
import { base64ToUint8Array, parseDataUrl } from '@/core/chat/attachment-processor';
import {
  generateCoverPng,
  xmlEscape,
  type RenderedVisualAsset,
} from '@/core/epub/math-and-visuals';
import { compileMarkdownToEpubXhtml } from '@/core/epub/xhtml-compiler';
import { validateEpubBinary } from '@/core/epub/epub-validator';
import { buildZipArchive, type ZipInputEntry } from '@/core/epub/zip-writer';

export interface GeneratedEpubArtifact {
  edition: EpubEdition;
  epubBytes: Uint8Array;
  validation: EpubValidationSummary;
  previewHtmlPages: Array<{ title: string; html: string }>;
}

export function createDefaultEpubSettings(
  conversation: Conversation,
  authorName: string,
  existingEditionCount: number,
  rememberedSettings?: Partial<EpubExportSettings>,
): EpubExportSettings {
  const nextNumber = existingEditionCount + 1;
  return {
    editionName: nextNumber === 1 ? 'First Edition' : `Edition ${nextNumber}`,
    editionDescription: '',
    bookTitle: conversation.title || 'AI Conversation',
    subtitle: '',
    author: rememberedSettings?.author || authorName || 'Personal Knowledge Archive',
    language: rememberedSettings?.language || 'en',
    chapterMode: rememberedSettings?.chapterMode || 'qa_chapters',
    includeUserQuestions: rememberedSettings?.includeUserQuestions ?? true,
    includeTimestamps: rememberedSettings?.includeTimestamps ?? true,
    includeProviderMetadata: rememberedSettings?.includeProviderMetadata ?? true,
    includeReasoningSummaries: rememberedSettings?.includeReasoningSummaries ?? false,
    includeToc: rememberedSettings?.includeToc ?? true,
    fontSizeScale: rememberedSettings?.fontSizeScale ?? 1.0,
    fontFamily: rememberedSettings?.fontFamily || 'reader_default',
    lineHeight: rememberedSettings?.lineHeight ?? 1.6,
    coverTemplate:
      rememberedSettings?.coverTemplate && rememberedSettings.coverTemplate !== 'custom_image'
        ? rememberedSettings.coverTemplate
        : 'editorial_classic',
    showChapterNumbers: rememberedSettings?.showChapterNumbers ?? true,
    skipErroredTurns: rememberedSettings?.skipErroredTurns ?? false,
    bookPolishMode: rememberedSettings?.bookPolishMode ?? false,
    starredOnly: false,
    includeAiAppendix: false,
    aiAppendixMarkdown: '',
  };
}

/**
 * Generates a universal, reflowable, standards-compliant EPUB 3.3 ebook from a complete
 * persisted conversation snapshot, validates it thoroughly before returning, and never
 * silently omits content.
 */
export async function generateValidatedEpub(
  conversation: Conversation,
  allPersistedMessages: ChatMessage[],
  rawSettings: EpubExportSettings,
): Promise<GeneratedEpubArtifact> {
  const curatedMessages = curateMessagesForEpub(allPersistedMessages, rawSettings);
  if (curatedMessages.length === 0) {
    throw new Error(
      rawSettings.starredOnly
        ? 'No starred messages found in this conversation. Star at least one message first or switch back to All Turns.'
        : 'No eligible messages selected for EPUB export. Select at least one message to generate an ebook.',
    );
  }

  const settings: EpubExportSettings = {
    ...rawSettings,
    bookTitle: rawSettings.bookTitle?.trim() || conversation.title?.trim() || 'AI Conversation',
    editionName: rawSettings.editionName?.trim() || 'Edition',
    author: rawSettings.author?.trim() || 'Personal Knowledge Archive',
    language: /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/.test((rawSettings.language || '').trim())
      ? rawSettings.language.trim()
      : 'en',
  };

  // Organize curated persisted conversation chronologically
  const chapters = organizeConversationIntoChapters(curatedMessages, settings.chapterMode, {
    bookTitle: settings.bookTitle,
    includeUserQuestions: settings.includeUserQuestions,
    customChapterBreaks: settings.customChapterBreaks,
  });

  return assembleValidatedEpubPackage({
    primaryConversation: conversation,
    sourceConversations: [conversation],
    allEligibleMessages: curatedMessages,
    chapters,
    settings,
    isAnthology: false,
  });
}

/**
 * Compiles multiple persisted conversations into ONE unified, standards-compliant EPUB 3.3
 * Anthology / Omnibus ebook. Each conversation becomes its own chapter section with unified TOC.
 */
export async function generateAnthologyEpub(
  sources: Array<{ conversation: Conversation; messages: ChatMessage[] }>,
  rawSettings: EpubExportSettings,
): Promise<GeneratedEpubArtifact> {
  if (sources.length === 0) {
    throw new Error('Select at least one conversation to build an Anthology EPUB.');
  }

  const primaryConversation = sources[0].conversation;
  const settings: EpubExportSettings = {
    ...rawSettings,
    bookTitle:
      rawSettings.bookTitle?.trim() ||
      `AI Knowledge Anthology (${sources.length} Discussions)`,
    editionName: rawSettings.editionName?.trim() || 'Anthology Edition',
    author: rawSettings.author?.trim() || 'Personal Knowledge Archive',
    language: /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/.test((rawSettings.language || '').trim())
      ? rawSettings.language.trim()
      : 'en',
  };

  const chapters: OrganizedChapter[] = [];
  const allEligibleMessages: ChatMessage[] = [];
  const includedConversations: Conversation[] = [];

  for (const src of sources) {
    const curated = curateMessagesForEpub(src.messages, {
      ...settings,
      includedMessageIds: undefined,
    });
    const visible = settings.includeUserQuestions
      ? curated
      : curated.filter((m) => m.role === 'assistant');
    if (visible.length === 0) continue;

    includedConversations.push(src.conversation);
    allEligibleMessages.push(...visible);

    const idx = chapters.length + 1;
    const padded = String(idx).padStart(3, '0');
    chapters.push({
      index: idx,
      id: `chapter-${padded}`,
      filename: `chapters/chapter-${padded}.xhtml`,
      title: src.conversation.title || `Discussion ${idx}`,
      messages: visible,
    });
  }

  if (chapters.length === 0) {
    throw new Error('Selected conversations contain no exportable messages for the Anthology EPUB.');
  }

  return assembleValidatedEpubPackage({
    primaryConversation,
    sourceConversations: includedConversations,
    allEligibleMessages,
    chapters,
    settings,
    isAnthology: true,
  });
}

async function assembleValidatedEpubPackage(opts: {
  primaryConversation: Conversation;
  sourceConversations: Conversation[];
  allEligibleMessages: ChatMessage[];
  chapters: OrganizedChapter[];
  settings: EpubExportSettings;
  isAnthology: boolean;
}): Promise<GeneratedEpubArtifact> {
  const {
    primaryConversation,
    sourceConversations,
    allEligibleMessages,
    chapters,
    settings,
    isAnthology,
  } = opts;

  const enc = new TextEncoder();
  const editionId = createId('epub');
  const rawUuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
          const r = (Math.random() * 16) | 0;
          const v = c === 'x' ? r : (r & 0x3) | 0x8;
          return v.toString(16);
        });
  const bookUuid = `urn:uuid:${rawUuid}`;
  const createdIso = new Date().toISOString();
  const modifiedIso = createdIso.replace(/\.\d{3}Z$/, 'Z');
  const pubDate = createdIso.slice(0, 10);

  // Collect visual assets (math SVGs, fallback diagrams, wide tables) across all chapters
  const assetCounter = { next: 0 };
  const visualAssets: RenderedVisualAsset[] = [];
  const compiledChapters: Array<{ chapter: OrganizedChapter; xhtml: string; bodyHtml: string }> = [];
  const expectedMessageIds: string[] = [];

  for (const chapter of chapters) {
    const turnBlocks: string[] = [];

    for (const msg of chapter.messages) {
      expectedMessageIds.push(msg.id);
      const isUser = msg.role === 'user';
      const effectiveMarkdown =
        !isUser && settings.bookPolishMode
          ? polishAssistantMarkdownForBook(msg.rawMarkdown)
          : msg.rawMarkdown;
      const compiled = compileMarkdownToEpubXhtml(effectiveMarkdown, assetCounter);
      visualAssets.push(...compiled.assets);

      const metaParts: string[] = [];
      if (isUser) {
        metaParts.push('Question');
      } else {
        const providerName = msg.providerId ? PROVIDERS[msg.providerId]?.shortName ?? msg.providerId : 'AI';
        const modelLabel = msg.modelDisplayNameSnapshot || msg.modelId || 'Assistant';
        if (settings.includeProviderMetadata) {
          let label = `${providerName} · ${modelLabel}`;
          if (msg.thinkingConfigUsed && msg.thinkingConfigUsed.kind !== 'unsupported') {
            label += ` (${formatThinkingSelectionShort(msg.thinkingConfigUsed)})`;
          }
          metaParts.push(label);
        } else {
          metaParts.push('Response');
        }
      }

      if (settings.includeTimestamps && msg.createdAt) {
        const formatted = msg.createdAt.replace('T', ' ').slice(0, 16) + ' UTC';
        metaParts.push(formatted);
      }

      let reasoningBlock = '';
      if (settings.includeReasoningSummaries && !isUser && msg.reasoningSummary?.trim()) {
        const compiledReasoning = compileMarkdownToEpubXhtml(msg.reasoningSummary, assetCounter);
        visualAssets.push(...compiledReasoning.assets);
        reasoningBlock =
          `<aside class="reasoning-summary">` +
          `<div class="reasoning-label">Provider Reasoning Summary</div>` +
          `${compiledReasoning.xhtmlFragment}` +
          `</aside>`;
      }

      const roleClass = isUser ? 'turn turn-user' : 'turn turn-assistant';
      const headerHtml =
        `<div class="turn-meta">` +
        `<span class="turn-role">${xmlEscape(metaParts[0])}</span>` +
        (metaParts[1] ? `<span class="turn-time"> · ${xmlEscape(metaParts[1])}</span>` : '') +
        `</div>`;

      // Embed real image attachments directly into OEBPS/images/ + note attached documents
      let attachmentsHtml = '';
      if (msg.attachments && msg.attachments.length > 0) {
        const attBlocks: string[] = [];
        for (const att of msg.attachments) {
          if (att.kind === 'image' && att.dataUrl) {
            const parsed = parseDataUrl(att.dataUrl);
            if (parsed && /^image\/(png|jpeg|jpg|webp|gif)$/.test(parsed.mimeType)) {
              const normMime = (
                parsed.mimeType === 'image/jpg' ? 'image/jpeg' : parsed.mimeType
              ) as RenderedVisualAsset['mediaType'];
              const ext =
                normMime === 'image/png'
                  ? 'png'
                  : normMime === 'image/webp'
                    ? 'webp'
                    : normMime === 'image/gif'
                      ? 'gif'
                      : 'jpg';
              const idxNum = ++assetCounter.next;
              const filename = `images/attach-${String(idxNum).padStart(3, '0')}.${ext}`;
              visualAssets.push({
                filename,
                mediaType: normMime,
                bytes: base64ToUint8Array(parsed.base64),
                altText: att.name,
                isBlock: true,
              });
              attBlocks.push(
                `<figure class="visual-block">` +
                  `<img src="../${xmlEscape(filename)}" alt="${xmlEscape(att.name)}" class="visual-img" />` +
                  `<figcaption class="visual-caption">Attached image: ${xmlEscape(att.name)}</figcaption>` +
                  `</figure>`,
              );
            }
          } else {
            attBlocks.push(
              `<p class="visual-caption">Attached ${att.kind === 'pdf_text' ? 'PDF' : 'file'}: ${xmlEscape(att.name)}</p>`,
            );
          }
        }
        attachmentsHtml = attBlocks.join('\n');
      }

      turnBlocks.push(
        `<section id="msg-${xmlEscape(msg.id)}" class="${roleClass}">` +
          headerHtml +
          reasoningBlock +
          attachmentsHtml +
          `<div class="turn-body">${compiled.xhtmlFragment}</div>` +
          `</section>`,
      );
    }

    const chapterLabelPrefix = isAnthology ? `Part ${chapter.index}` : `Chapter ${chapter.index}`;
    const chapterHeading = settings.showChapterNumbers && chapters.length > 1
      ? `<p class="chapter-number">${chapterLabelPrefix}</p><h1 class="chapter-title">${xmlEscape(chapter.title)}</h1>`
      : `<h1 class="chapter-title">${xmlEscape(chapter.title)}</h1>`;

    const bodyHtml = `<article class="chapter-article">${chapterHeading}\n${turnBlocks.join('\n')}\n</article>`;
    const fullChapterXhtml = wrapXhtmlDocument({
      title: chapter.title,
      language: settings.language || 'en',
      cssHref: '../styles/ebook.css',
      body: bodyHtml,
    });

    compiledChapters.push({ chapter, xhtml: fullChapterXhtml, bodyHtml });
  }

  // Optional Non-Destructive Back-Matter Appendix (Key Takeaways & Glossary)
  const finalChapters: OrganizedChapter[] = [...chapters];
  if (settings.includeAiAppendix && settings.aiAppendixMarkdown?.trim()) {
    const appendixCompiled = compileMarkdownToEpubXhtml(
      settings.aiAppendixMarkdown.trim(),
      assetCounter,
    );
    visualAssets.push(...appendixCompiled.assets);
    const appendixChapter: OrganizedChapter = {
      index: finalChapters.length + 1,
      id: 'appendix-takeaways',
      filename: 'chapters/appendix.xhtml',
      title: 'Appendix: Key Takeaways & Glossary',
      messages: [],
    };
    const appendixBody = `<article class="chapter-article"><p class="chapter-number">Appendix</p><h1 class="chapter-title">Key Takeaways &amp; Glossary</h1><div class="turn-body">${appendixCompiled.xhtmlFragment}</div></article>`;
    const appendixXhtml = wrapXhtmlDocument({
      title: appendixChapter.title,
      language: settings.language || 'en',
      cssHref: '../styles/ebook.css',
      body: appendixBody,
    });
    finalChapters.push(appendixChapter);
    compiledChapters.push({ chapter: appendixChapter, xhtml: appendixXhtml, bodyHtml: appendixBody });
  }

  // Generate 1600x2400 (or pure-JS fallback in Node) PNG cover
  const cover = generateCoverPng({
    template: settings.coverTemplate,
    title: settings.bookTitle,
    subtitle: settings.subtitle,
    author: settings.author,
    editionName: settings.editionName,
    customCoverDataUrl: settings.customCoverDataUrl,
  });

  // Stylesheet (Universal Reflowable, Night-Mode & E-Ink Safe, Reader-Controlled)
  const cssContent = buildUniversalEpubCss(settings);

  // Cover page XHTML
  const coverXhtml = wrapXhtmlDocument({
    title: 'Cover',
    language: settings.language || 'en',
    cssHref: 'styles/ebook.css',
    body: `<div class="cover-page"><img src="images/cover.png" alt="${xmlEscape(settings.bookTitle)} Cover" class="cover-img" /></div>`,
  });

  // Title page XHTML
  const providerSummary = Array.from(
    new Set(
      allEligibleMessages
        .filter((m) => m.role === 'assistant' && (m.modelDisplayNameSnapshot || m.modelId))
        .map((m) => {
          const p = m.providerId ? PROVIDERS[m.providerId]?.shortName : '';
          return p ? `${p} (${m.modelDisplayNameSnapshot || m.modelId})` : m.modelDisplayNameSnapshot || m.modelId!;
        }),
    ),
  );

  const titlePageBody = [
    `<section class="title-page">`,
    `<p class="tp-edition">${xmlEscape(settings.editionName)}</p>`,
    `<h1 class="tp-title">${xmlEscape(settings.bookTitle)}</h1>`,
    settings.subtitle?.trim() ? `<p class="tp-subtitle">${xmlEscape(settings.subtitle.trim())}</p>` : '',
    `<p class="tp-author">By ${xmlEscape(settings.author || 'Personal Knowledge Archive')}</p>`,
    `<hr class="tp-rule" />`,
    `<dl class="tp-meta">`,
    `<dt>Published</dt><dd>${xmlEscape(pubDate)}</dd>`,
    isAnthology
      ? `<dt>Collected Discussions</dt><dd>${sourceConversations.length} conversations</dd>`
      : '',
    `<dt>Messages Included</dt><dd>${expectedMessageIds.length}</dd>`,
    `<dt>Chapters</dt><dd>${finalChapters.length}</dd>`,
    providerSummary.length > 0 && settings.includeProviderMetadata
      ? `<dt>AI Models Featured</dt><dd>${xmlEscape(providerSummary.join(', '))}</dd>`
      : '',
    settings.editionDescription?.trim()
      ? `<dt>Edition Notes</dt><dd>${xmlEscape(settings.editionDescription.trim())}</dd>`
      : '',
    `</dl>`,
    `<p class="tp-colophon">Created with AI-to-EPUB · Universal Reflowable EPUB 3</p>`,
    `</section>`,
  ]
    .filter(Boolean)
    .join('\n');

  const titlePageXhtml = wrapXhtmlDocument({
    title: settings.bookTitle,
    language: settings.language || 'en',
    cssHref: 'styles/ebook.css',
    body: titlePageBody,
  });

  // EPUB 3 Navigation Document (nav.xhtml)
  const navXhtml = buildNavXhtml(settings, finalChapters, isAnthology);

  // EPUB 2 Compatibility NCX (toc.ncx) for broad Kobo / legacy reader support
  const tocNcx = buildTocNcx(bookUuid, settings, finalChapters, isAnthology);

  // EPUB 3 Package Document (content.opf)
  const contentOpf = buildContentOpf({
    bookUuid,
    settings,
    pubDate,
    modifiedIso,
    chapters: finalChapters,
    visualAssets,
  });

  // META-INF/container.xml
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml" />
  </rootfiles>
</container>
`;

  // Assemble all ZIP entries
  const zipEntries: ZipInputEntry[] = [
    { path: 'mimetype', data: enc.encode('application/epub+zip'), store: true },
    { path: 'META-INF/container.xml', data: enc.encode(containerXml) },
    { path: 'OEBPS/content.opf', data: enc.encode(contentOpf) },
    { path: 'OEBPS/nav.xhtml', data: enc.encode(navXhtml) },
    { path: 'OEBPS/toc.ncx', data: enc.encode(tocNcx) },
    { path: 'OEBPS/styles/ebook.css', data: enc.encode(cssContent) },
    { path: 'OEBPS/cover.xhtml', data: enc.encode(coverXhtml) },
    { path: 'OEBPS/titlepage.xhtml', data: enc.encode(titlePageXhtml) },
    { path: 'OEBPS/images/cover.png', data: cover.bytes },
  ];

  for (const compiled of compiledChapters) {
    zipEntries.push({
      path: `OEBPS/${compiled.chapter.filename}`,
      data: enc.encode(compiled.xhtml),
    });
  }

  for (const asset of visualAssets) {
    zipEntries.push({
      path: `OEBPS/${asset.filename}`,
      data: asset.bytes,
    });
  }

  const epubBytes = buildZipArchive(zipEntries, true);

  // Mandatory pre-save validation before reporting success!
  const validation = validateEpubBinary(epubBytes, {
    expectedMessageIds,
    expectedMinimumChapters: finalChapters.length,
  });

  if (!validation.valid) {
    throw new Error(
      `EPUB validation failed and export was blocked:\n${validation.errors.join('\n')}`,
    );
  }

  const fileSha256 = await sha256Hex(epubBytes);
  const edition: EpubEdition = {
    id: editionId,
    conversationId: primaryConversation.id,
    sourceConversationIds: isAnthology ? sourceConversations.map((c) => c.id) : undefined,
    isAnthology: isAnthology || undefined,
    conversationTitleSnapshot: isAnthology
      ? `Anthology (${sourceConversations.length} chats): ${sourceConversations.map((c) => c.title).slice(0, 3).join(', ')}`
      : primaryConversation.title,
    editionName: settings.editionName.trim() || 'Edition',
    editionDescription: settings.editionDescription?.trim() || undefined,
    bookTitle: settings.bookTitle.trim() || primaryConversation.title,
    subtitle: settings.subtitle?.trim() || undefined,
    author: settings.author.trim() || 'Personal Knowledge Archive',
    messageCountSnapshot: expectedMessageIds.length,
    chapterCount: finalChapters.length,
    fileSha256,
    fileSizeBytes: epubBytes.byteLength,
    coverDataUrl: cover.dataUrl,
    settings: { ...settings },
    binaryStorageKey: `epub_bin_${editionId}`,
    validationSummary: validation,
    createdAt: createdIso,
  };

  const previewHtmlPages: Array<{ title: string; html: string }> = [
    { title: 'Title Page', html: `<style>${cssContent}</style>${titlePageBody}` },
    ...compiledChapters.map((c) => ({
      title:
        c.chapter.id === 'appendix-takeaways'
          ? c.chapter.title
          : `${isAnthology ? 'Pt.' : 'Ch.'} ${c.chapter.index}: ${c.chapter.title}`,
      html: `<style>${cssContent}</style>${c.bodyHtml}`,
    })),
  ];

  return {
    edition,
    epubBytes,
    validation,
    previewHtmlPages,
  };
}

function wrapXhtmlDocument(opts: {
  title: string;
  language: string;
  cssHref: string;
  body: string;
}): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${xmlEscape(opts.language)}" lang="${xmlEscape(opts.language)}">
<head>
  <meta charset="UTF-8" />
  <title>${xmlEscape(opts.title)}</title>
  <link rel="stylesheet" type="text/css" href="${xmlEscape(opts.cssHref)}" />
</head>
<body>
${opts.body}
</body>
</html>
`;
}

function formatTocChapterLabel(
  ch: OrganizedChapter,
  settings: EpubExportSettings,
  totalChapters: number,
  isAnthology: boolean,
): string {
  if (ch.id === 'appendix-takeaways') return ch.title;
  if (settings.showChapterNumbers && totalChapters > 1) {
    return `${isAnthology ? 'Part' : 'Chapter'} ${ch.index}: ${ch.title}`;
  }
  return ch.title;
}

function buildNavXhtml(
  settings: EpubExportSettings,
  chapters: OrganizedChapter[],
  isAnthology = false,
): string {
  const chapterLis = chapters
    .map((ch) => {
      const label = formatTocChapterLabel(ch, settings, chapters.length, isAnthology);
      return `      <li><a href="${xmlEscape(ch.filename)}">${xmlEscape(label)}</a></li>`;
    })
    .join('\n');

  const body = `<nav epub:type="toc" id="toc" class="toc-nav">
  <h1>Table of Contents</h1>
  <ol class="toc-list">
    <li><a href="titlepage.xhtml">Title Page</a></li>
${chapterLis}
  </ol>
</nav>
<nav epub:type="landmarks" id="landmarks" hidden="hidden">
  <h2>Landmarks</h2>
  <ol>
    <li><a epub:type="cover" href="cover.xhtml">Cover</a></li>
    <li><a epub:type="titlepage" href="titlepage.xhtml">Title Page</a></li>
    <li><a epub:type="toc" href="nav.xhtml">Table of Contents</a></li>
    <li><a epub:type="bodymatter" href="${xmlEscape(chapters[0]?.filename || 'chapters/chapter-001.xhtml')}">Start of Reading</a></li>
  </ol>
</nav>`;

  return wrapXhtmlDocument({
    title: 'Table of Contents',
    language: settings.language || 'en',
    cssHref: 'styles/ebook.css',
    body,
  });
}

function buildTocNcx(
  bookUuid: string,
  settings: EpubExportSettings,
  chapters: OrganizedChapter[],
  isAnthology = false,
): string {
  let playOrder = 1;
  const navPoints: string[] = [
    `    <navPoint id="navPoint-title" playOrder="${playOrder++}">
      <navLabel><text>Title Page</text></navLabel>
      <content src="titlepage.xhtml" />
    </navPoint>`,
  ];

  for (const ch of chapters) {
    const label = formatTocChapterLabel(ch, settings, chapters.length, isAnthology);
    navPoints.push(
      `    <navPoint id="navPoint-${ch.id}" playOrder="${playOrder++}">
      <navLabel><text>${xmlEscape(label)}</text></navLabel>
      <content src="${xmlEscape(ch.filename)}" />
    </navPoint>`,
    );
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${xmlEscape(bookUuid)}" />
    <meta name="dtb:depth" content="1" />
    <meta name="dtb:totalPageCount" content="0" />
    <meta name="dtb:maxPageNumber" content="0" />
  </head>
  <docTitle>
    <text>${xmlEscape(settings.bookTitle)}</text>
  </docTitle>
  <navMap>
${navPoints.join('\n')}
  </navMap>
</ncx>
`;
}

function buildContentOpf(opts: {
  bookUuid: string;
  settings: EpubExportSettings;
  pubDate: string;
  modifiedIso: string;
  chapters: OrganizedChapter[];
  visualAssets: RenderedVisualAsset[];
}): string {
  const { bookUuid, settings, pubDate, modifiedIso, chapters, visualAssets } = opts;

  const subtitleMeta = settings.subtitle?.trim()
    ? `    <dc:title id="subtitle">${xmlEscape(settings.subtitle.trim())}</dc:title>
    <meta refines="#subtitle" property="title-type">subtitle</meta>`
    : '';

  const descriptionMeta = settings.editionDescription?.trim()
    ? `    <dc:description>${xmlEscape(settings.editionDescription.trim())}</dc:description>`
    : '';

  const manifestLines: string[] = [
    `    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav" />`,
    `    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml" />`,
    `    <item id="css" href="styles/ebook.css" media-type="text/css" />`,
    `    <item id="cover-image" href="images/cover.png" media-type="image/png" properties="cover-image" />`,
    `    <item id="cover-page" href="cover.xhtml" media-type="application/xhtml+xml" />`,
    `    <item id="title-page" href="titlepage.xhtml" media-type="application/xhtml+xml" />`,
  ];

  for (const ch of chapters) {
    manifestLines.push(
      `    <item id="${xmlEscape(ch.id)}" href="${xmlEscape(ch.filename)}" media-type="application/xhtml+xml" />`,
    );
  }

  visualAssets.forEach((asset, idx) => {
    manifestLines.push(
      `    <item id="asset-${idx + 1}" href="${xmlEscape(asset.filename)}" media-type="${xmlEscape(asset.mediaType)}" />`,
    );
  });

  const spineLines: string[] = [
    `    <itemref idref="cover-page" linear="yes" />`,
    `    <itemref idref="title-page" linear="yes" />`,
  ];
  if (settings.includeToc) {
    spineLines.push(`    <itemref idref="nav" linear="yes" />`);
  }
  for (const ch of chapters) {
    spineLines.push(`    <itemref idref="${xmlEscape(ch.id)}" linear="yes" />`);
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id" xml:lang="${xmlEscape(settings.language || 'en')}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="pub-id">${xmlEscape(bookUuid)}</dc:identifier>
    <dc:title id="main-title">${xmlEscape(settings.bookTitle)}</dc:title>
    <meta refines="#main-title" property="title-type">main</meta>
${subtitleMeta}
    <dc:creator id="creator">${xmlEscape(settings.author || 'Personal Knowledge Archive')}</dc:creator>
    <dc:language>${xmlEscape(settings.language || 'en')}</dc:language>
    <dc:date>${xmlEscape(pubDate)}</dc:date>
    <dc:publisher>AI-to-EPUB</dc:publisher>
${descriptionMeta}
    <meta property="dcterms:modified">${xmlEscape(modifiedIso)}</meta>
    <meta name="cover" content="cover-image" />
  </metadata>
  <manifest>
${manifestLines.join('\n')}
  </manifest>
  <spine toc="ncx">
${spineLines.join('\n')}
  </spine>
</package>
`;
}

/**
 * Universal Reflowable EPUB 3 Stylesheet:
 * - Respects Kindle Paperwhite, Kobo Clara/Libra/Sage, Calibre, and Readium user font/size/theme settings.
 * - Avoids hardcoded page background/foreground colors so Night Mode / Inverted E-Ink works cleanly.
 * - Uses relative em/rem spacing, safe wrapping for code blocks, and centered vertical block figures.
 */
function buildUniversalEpubCss(settings: EpubExportSettings): string {
  const fontFamilyRule =
    settings.fontFamily === 'serif'
      ? 'font-family: Georgia, "Palatino Linotype", "Book Antiqua", serif;'
      : settings.fontFamily === 'sans-serif'
        ? 'font-family: "Helvetica Neue", Arial, "Liberation Sans", sans-serif;'
        : '/* Reader default font preserved */';

  const baseSizeEm = Number.isFinite(settings.fontSizeScale)
    ? Math.max(0.8, Math.min(1.5, settings.fontSizeScale))
    : 1.0;

  const lineHeight = Number.isFinite(settings.lineHeight)
    ? Math.max(1.25, Math.min(2.1, settings.lineHeight))
    : 1.6;

  return `/* Universal Reflowable EPUB 3 Stylesheet (Kindle, Kobo, Readium, Calibre) */
html {
  margin: 0;
  padding: 0;
}

body {
  ${fontFamilyRule}
  font-size: ${baseSizeEm.toFixed(2)}em;
  line-height: ${lineHeight.toFixed(2)};
  margin: 0;
  padding: 0 0.4em;
  orphans: 2;
  widows: 2;
}

.cover-page {
  text-align: center;
  margin: 0;
  padding: 0;
}

.cover-img {
  max-width: 100%;
  max-height: 98vh;
  height: auto;
  width: auto;
}

.title-page {
  margin: 12% 0 6%;
  text-align: left;
}

.tp-edition {
  font-size: 0.85em;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  font-weight: bold;
  margin-bottom: 0.6em;
}

.tp-title {
  font-size: 2.0em;
  line-height: 1.2;
  margin: 0.2em 0 0.4em;
}

.tp-subtitle {
  font-size: 1.15em;
  font-style: italic;
  margin: 0 0 1em;
}

.tp-author {
  font-size: 1.05em;
  font-weight: bold;
  margin: 1em 0;
}

.tp-rule {
  border: 0;
  border-top: 1px solid currentColor;
  margin: 1.4em 0;
  opacity: 0.35;
}

.tp-meta dt {
  font-size: 0.82em;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  font-weight: bold;
  margin-top: 0.7em;
}

.tp-meta dd {
  margin: 0.15em 0 0 0;
}

.tp-colophon {
  margin-top: 2.5em;
  font-size: 0.82em;
  opacity: 0.75;
}

.toc-nav h1 {
  font-size: 1.5em;
  margin: 0.8em 0;
}

.toc-list {
  padding-left: 1.3em;
}

.toc-list li {
  margin: 0.45em 0;
}

.chapter-number {
  font-size: 0.82em;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  font-weight: bold;
  margin: 1.2em 0 0.2em;
  page-break-after: avoid;
}

.chapter-title {
  font-size: 1.55em;
  line-height: 1.25;
  margin: 0.2em 0 1em;
  padding-bottom: 0.4em;
  border-bottom: 1px solid currentColor;
  page-break-after: avoid;
}

h1, h2, h3, h4 {
  line-height: 1.3;
  page-break-after: avoid;
}

h2 { font-size: 1.25em; margin: 1.2em 0 0.45em; }
h3 { font-size: 1.1em; margin: 1em 0 0.35em; }

p {
  margin: 0.55em 0;
  text-indent: 0;
}

.turn {
  margin: 1.15em 0;
  padding: 0.7em 0 0.7em 0.85em;
  border-left: 2.5px solid currentColor;
}

.turn-user {
  border-left-width: 4px;
}

.turn-assistant {
  border-left-width: 1.5px;
}

.turn-meta {
  font-size: 0.8em;
  font-weight: bold;
  letter-spacing: 0.02em;
  margin-bottom: 0.45em;
  opacity: 0.82;
  page-break-after: avoid;
}

.turn-time {
  font-weight: normal;
}

.reasoning-summary {
  margin: 0.6em 0 0.8em;
  padding: 0.55em 0.75em;
  border: 1px dashed currentColor;
  font-size: 0.9em;
}

.reasoning-label {
  font-weight: bold;
  font-size: 0.85em;
  text-transform: uppercase;
  margin-bottom: 0.3em;
}

blockquote {
  margin: 0.75em 0;
  padding: 0.2em 0 0.2em 0.9em;
  border-left: 2px solid currentColor;
  font-style: italic;
}

ul, ol {
  margin: 0.55em 0;
  padding-left: 1.5em;
}

li {
  margin: 0.25em 0;
}

/* E-ink & Night-mode safe code styling (no hardcoded light/dark backgrounds) */
code {
  font-family: "DejaVu Sans Mono", "Courier New", Courier, monospace;
  font-size: 0.88em;
}

.code-container {
  margin: 0.85em 0;
  border: 1px solid currentColor;
  padding: 0.55em 0.7em;
  page-break-inside: avoid;
}

.code-lang {
  font-family: sans-serif;
  font-size: 0.72em;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  font-weight: bold;
  margin-bottom: 0.35em;
  opacity: 0.78;
}

.code-block {
  margin: 0;
  padding: 0;
  white-space: pre-wrap;
  word-wrap: break-word;
  overflow-wrap: anywhere;
  font-size: 0.82em;
  line-height: 1.45;
}

/* Subtle typographic syntax emphasis compatible with e-ink and night mode */
.hljs-keyword, .hljs-built_in, .hljs-selector-tag { font-weight: bold; }
.hljs-comment, .hljs-quote { font-style: italic; opacity: 0.72; }
.hljs-title, .hljs-section, .hljs-function { text-decoration: underline; }
.hljs-string { font-style: italic; }

/* Responsive tables */
.table-wrap {
  margin: 0.85em 0;
  max-width: 100%;
  overflow-x: auto;
}

table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.88em;
}

th, td {
  border: 1px solid currentColor;
  padding: 0.35em 0.45em;
  text-align: left;
  vertical-align: top;
  word-wrap: break-word;
}

th {
  font-weight: bold;
}

/* Math & Vertical Next-Line Fallback Visual Blocks */
.math-inline {
  vertical-align: middle;
  max-height: 1.45em;
  max-width: 96%;
  height: auto;
  width: auto;
}

.visual-block {
  display: block;
  clear: both;
  margin: 0.9em 0;
  text-align: center;
  page-break-inside: avoid;
}

.visual-img {
  display: block;
  margin: 0 auto;
  max-width: 100%;
  height: auto;
}

.visual-caption {
  font-size: 0.78em;
  font-style: italic;
  margin-top: 0.35em;
  opacity: 0.8;
}
`;
}
