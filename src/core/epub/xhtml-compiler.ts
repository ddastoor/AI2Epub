import MarkdownIt from 'markdown-it';
import hljs from 'highlight.js';
import {
  renderFallbackTextBlockImage,
  renderMathToVisualAsset,
  renderWideTableToVisualAsset,
  xmlEscape,
  type RenderedVisualAsset,
} from '@/core/epub/math-and-visuals';

export interface CompiledXhtmlResult {
  xhtmlFragment: string;
  assets: RenderedVisualAsset[];
}

interface PlaceholderItem {
  token: string;
  xhtml: string;
}

const VISUAL_BLOCK_LANGS = new Set(['mermaid', 'svg', 'graphviz', 'dot', 'plantuml', 'chart', 'ascii']);

/**
 * Compiles raw Markdown (with GFM tables, fenced syntax-highlighted code blocks,
 * inline/block LaTeX math, diagrams, links, and lists) into strictly valid EPUB 3.3 XHTML.
 *
 * Complex visual blocks (display math, Mermaid/SVG/diagram fences, and ultra-wide tables > 5 cols)
 * are automatically converted into standalone vertical-next-line SVG images with accessible alt text
 * for guaranteed rendering across Kindle Paperwhite, Kobo Clara/Libra/Sage, Calibre, and Readium.
 */
export function compileMarkdownToEpubXhtml(
  rawMarkdown: string,
  assetCounter: { next: number },
): CompiledXhtmlResult {
  const assets: RenderedVisualAsset[] = [];
  const placeholders: PlaceholderItem[] = [];

  const registerPlaceholder = (xhtml: string): string => {
    const token = `AI2EPUBPLACEHOLDER${placeholders.length}ENDTOKEN`;
    placeholders.push({ token, xhtml });
    return token;
  };

  // Step 1a: CommonMark-accurate line scanner for fenced code blocks (``` and ~~~, 3+ chars,
  // supporting info strings with spaces, nested 4-backtick blocks, unclosed fences at EOF,
  // and indented fences inside lists/blockquotes) so math & table passes never touch code!
  const codeFences: Array<{ token: string; lang: string; code: string }> = [];
  const rawMasks: Array<{ token: string; raw: string }> = [];

  const registerRawMask = (raw: string): string => {
    const token = `AI2EPUBRAWMASK${rawMasks.length}ENDTOKEN`;
    rawMasks.push({ token, raw });
    return token;
  };

  const unmaskRaw = (text: string): string => {
    let out = text;
    for (let i = rawMasks.length - 1; i >= 0; i--) {
      // Use split/join (never String.replace with a string arg) so `$` / ``$` `` / `$'` / `$&`
      // inside code spans are NEVER interpreted as JS RegExp replacement patterns!
      out = out.split(rawMasks[i].token).join(rawMasks[i].raw);
    }
    return out;
  };

  let working = extractFencedCodeBlocks(
    rawMarkdown.replace(/\r\n/g, '\n'),
    codeFences,
    registerRawMask,
  );

  // Step 1b: Mask inline backtick code spans (`...`, ``...``, etc.) so `$HOME` / `$1` / `$$`
  // inside inline code never trigger LaTeX math or wide-table splitting!
  working = maskInlineCodeSpans(working, registerRawMask);

  // Step 2: Detect ultra-wide GFM tables (> 5 columns) BEFORE inline math substitution
  // so table SVG text always shows readable source expressions instead of placeholder tokens!
  working = working.replace(
    /(^\|[^\n]+\|\n\|[ \t:|-]+\|\n(?:\|[^\n]+\|\n?)+)/gm,
    (tableBlock) => {
      const lines = tableBlock
        .trim()
        .split('\n')
        .map((l) => l.trim());
      if (lines.length < 3) return tableBlock;
      const parseCells = (line: string) =>
        line
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => unmaskRaw(c.trim()).replace(/`+/g, ''));
      const headers = parseCells(lines[0]);
      if (headers.length <= 5) {
        // Normal 2–5 column tables render cleanly as responsive reflowable XHTML tables
        return tableBlock;
      }
      const rows = lines.slice(2).map(parseCells);
      const asset = renderWideTableToVisualAsset(headers, rows, ++assetCounter.next);
      assets.push(asset);
      const fig =
        `<figure class="visual-block table-block">` +
        `<img src="../${xmlEscape(asset.filename)}" alt="${xmlEscape(asset.altText)}" class="visual-img" />` +
        `<figcaption class="visual-caption">Wide table (${headers.length} columns) rendered as diagram for e-reader legibility.</figcaption>` +
        `</figure>`;
      return `\n\n${registerPlaceholder(fig)}\n\n`;
    },
  );

  // Step 3: Extract block display math ($$...$$ and \[...\]) -> vertical next-line visual block
  working = working.replace(
    /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]/g,
    (_full, g1: string | undefined, g2: string | undefined) => {
      const expr = unmaskRaw((g1 ?? g2 ?? '').trim());
      if (!expr) return '';
      const asset = renderMathToVisualAsset(expr, true, ++assetCounter.next);
      assets.push(asset);
      const fig =
        `<figure class="visual-block math-block">` +
        `<img src="../${xmlEscape(asset.filename)}" alt="${xmlEscape(asset.altText)}" class="visual-img math-img" />` +
        `</figure>`;
      return `\n\n${registerPlaceholder(fig)}\n\n`;
    },
  );

  // Step 4: Extract inline math ($...$ and \(...\)), ignoring currency like $100
  working = working.replace(
    /\\\(([^)\n]+?)\\\)|(?<![\\$\w])\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/g,
    (_full, g1: string | undefined, g2: string | undefined) => {
      const expr = unmaskRaw((g1 ?? g2 ?? '').trim());
      if (!expr) return _full;
      // If inline expression looks purely like money/number (e.g. $50), leave untouched
      if (/^\d[\d,.]*$/.test(expr)) return _full;
      // Complex multi-term inline math (matrices/cases/aligned) -> vertical next-line image for safety
      const isComplex = /\\begin\{|\\frac\{|\\sum|\\int|\\prod|\\matrix/.test(expr) && expr.length > 48;
      const asset = renderMathToVisualAsset(expr, isComplex, ++assetCounter.next);
      assets.push(asset);
      if (isComplex) {
        const fig =
          `<figure class="visual-block math-block">` +
          `<img src="../${xmlEscape(asset.filename)}" alt="${xmlEscape(asset.altText)}" class="visual-img math-img" />` +
          `</figure>`;
        return `\n\n${registerPlaceholder(fig)}\n\n`;
      }
      const inlineImg =
        `<img src="../${xmlEscape(asset.filename)}" alt="${xmlEscape(asset.altText)}" class="math-inline" />`;
      return registerPlaceholder(inlineImg);
    },
  );

  // Restore masked inline code spans and indented code fences cleanly before Markdown rendering
  working = unmaskRaw(working);

  // Step 5: Render Markdown with xhtmlOut: true and html: false (guarantees strict XML safety)
  const md = new MarkdownIt({
    html: false,
    xhtmlOut: true,
    breaks: false,
    linkify: true,
    typographer: false,
  });

  // Track whether each opened Markdown link is a valid external URL (keep <a>) or an
  // unresolvable relative/fragment/unsafe href from AI text (downgrade to safe <span>
  // so EPUBCheck and internal-link validation never fail on AI-hallucinated relative paths).
  const linkIsAnchorStack: boolean[] = [];
  const defaultRenderLinkOpen =
    md.renderer.rules.link_open ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
  const defaultRenderLinkClose =
    md.renderer.rules.link_close ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const hrefIdx = tokens[idx].attrIndex('href');
    const rawHref = hrefIdx >= 0 ? (tokens[idx].attrs?.[hrefIdx]?.[1] ?? '').trim() : '';
    const isSafeExternal = /^(https?:\/\/|mailto:)/i.test(rawHref);
    if (isSafeExternal) {
      linkIsAnchorStack.push(true);
      return defaultRenderLinkOpen(tokens, idx, options, env, self);
    }
    linkIsAnchorStack.push(false);
    return '<span class="text-link">';
  };

  md.renderer.rules.link_close = (tokens, idx, options, env, self) => {
    const wasAnchor = linkIsAnchorStack.pop();
    if (wasAnchor === false) {
      return '</span>';
    }
    return defaultRenderLinkClose(tokens, idx, options, env, self);
  };

  // Prevent external/remote or broken local Markdown images ![alt](url) in AI responses
  // from violating EPUB 3 offline resource rules (RSC-006) or failing broken-asset checks.
  md.renderer.rules.image = (tokens, idx) => {
    const token = tokens[idx];
    const src = (token.attrGet('src') || '').trim();
    const alt = (token.content || 'Image').trim();
    if (/^(https?:\/\/)/i.test(src)) {
      return `<a href="${xmlEscape(src)}" class="external-image-ref">[Image: ${xmlEscape(alt)}]</a>`;
    }
    return `<span class="external-image-ref">[Image: ${xmlEscape(alt)}]</span>`;
  };

  let html = md.render(working);

  // Step 6: Restore fenced code blocks (night-mode-safe semantic spans OR diagram visual image!)
  for (const fence of codeFences) {
    let replacement: string;
    if (VISUAL_BLOCK_LANGS.has(fence.lang)) {
      const padded = String(++assetCounter.next).padStart(4, '0');
      const asset = renderFallbackTextBlockImage(
        fence.code,
        `${fence.lang} diagram`,
        `images/diagram-${padded}.svg`,
      );
      assets.push(asset);
      replacement =
        `<figure class="visual-block diagram-block">` +
        `<img src="../${xmlEscape(asset.filename)}" alt="${xmlEscape(asset.altText)}" class="visual-img" />` +
        `</figure>`;
    } else {
      replacement = renderEinkSafeCodeBlock(fence.code, fence.lang);
    }

    html = replaceBlockTokenSafely(html, fence.token, replacement);
  }

  // Step 7: Restore math/table placeholders (unwrapping or splitting <p> around block <figure>)
  for (const item of placeholders) {
    if (item.xhtml.startsWith('<figure')) {
      html = replaceBlockTokenSafely(html, item.token, item.xhtml);
    } else {
      html = html.split(item.token).join(item.xhtml);
    }
  }

  // Step 8: Sanitize any residual non-XML control characters or unclosed void elements
  const cleanXhtml = enforceStrictXhtmlFragment(html);
  return { xhtmlFragment: cleanXhtml, assets };
}

/**
 * Replaces a block-level placeholder token without ever nesting block elements
 * (<figure>, <div>) inside an inline-only <p> element (which EPUBCheck rejects).
 * Uses function replacers / split+join so `$&`, ``$` ``, `$'`, and `$$` inside code blocks
 * are NEVER interpreted as JavaScript replacement patterns.
 */
function replaceBlockTokenSafely(html: string, token: string, blockXhtml: string): string {
  // Fast path: standalone paragraph containing only the token
  const standaloneRe = new RegExp(`<p>\\s*${token}\\s*</p>`, 'g');
  let out = html.replace(standaloneRe, () => blockXhtml);
  if (!out.includes(token)) return out;

  // If token remains inside a <p>...</p> alongside surrounding phrasing text, split the <p>
  const insideParaRe = new RegExp(`<p>([\\s\\S]*?)${token}([\\s\\S]*?)</p>`, 'g');
  out = out.replace(insideParaRe, (_full, before: string, after: string) => {
    const parts: string[] = [];
    if (before.trim()) parts.push(`<p>${before.trim()}</p>`);
    parts.push(blockXhtml);
    if (after.trim()) parts.push(`<p>${after.trim()}</p>`);
    return parts.join('\n');
  });

  return out.split(token).join(blockXhtml);
}

function renderEinkSafeCodeBlock(code: string, lang: string): string {
  const trimmedCode = code.replace(/\n$/, '');
  let innerHtml = '';
  try {
    if (lang && hljs.getLanguage(lang)) {
      innerHtml = hljs.highlight(trimmedCode, { language: lang, ignoreIllegals: true }).value;
    } else {
      innerHtml = xmlEscape(trimmedCode);
    }
  } catch {
    innerHtml = xmlEscape(trimmedCode);
  }

  // Clean highlight.js output to strict XHTML (escape bare ampersands if any, preserve <span class="...">)
  const safeInner = sanitizeHljsToXhtml(innerHtml);
  const langCaption = lang ? `<div class="code-lang">${xmlEscape(lang)}</div>` : '';
  return `<div class="code-container">${langCaption}<pre class="code-block"><code>${safeInner}</code></pre></div>`;
}

function sanitizeHljsToXhtml(html: string): string {
  // hljs only emits <span class="hljs-..."> and </span> plus escaped entities,
  // but normalize any malformed entities or control chars just in case.
  return stripIllegalXmlChars(html).replace(
    /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g,
    '&amp;',
  );
}

function stripIllegalXmlChars(text: string): string {
  // Remove illegal XML 1.0 control chars AND unpaired UTF-16 surrogates
  let out = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
  out = out.replace(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
    '',
  );
  return out;
}

const HTML_ENTITY_NUMERIC_MAP: Record<string, string> = {
  nbsp: '&#160;',
  mdash: '&#8212;',
  ndash: '&#8211;',
  hellip: '&#8230;',
  copy: '&#169;',
  reg: '&#174;',
  trade: '&#8482;',
  ldquo: '&#8220;',
  rdquo: '&#8221;',
  lsquo: '&#8216;',
  rsquo: '&#8217;',
  bull: '&#8226;',
  middot: '&#183;',
  times: '&#215;',
  divide: '&#247;',
  plusmn: '&#177;',
  deg: '&#176;',
  rarr: '&#8594;',
  larr: '&#8592;',
  harr: '&#8596;',
};

export function enforceStrictXhtmlFragment(html: string): string {
  return stripIllegalXmlChars(html)
    // Normalize void elements cleanly to self-closing XHTML without duplicating "/"
    // (handles <hr>, <hr/>, <hr />, <hr class="x" />, <br>, <br />, <img ...>, <img ... />, etc.)
    .replace(/<(br|hr|wbr)(\s[^<>]*?)?\s*\/?>/gi, (_m, tag: string, attrs?: string) => {
      const cleanAttrs = (attrs || '').replace(/\s*\/+\s*$/g, '').trimEnd();
      return `<${tag.toLowerCase()}${cleanAttrs} />`;
    })
    .replace(/<img(\s[^<>]*?)?\s*\/?>/gi, (_m, attrs?: string) => {
      const cleanAttrs = (attrs || '').replace(/\s*\/+\s*$/g, '').trimEnd();
      return `<img${cleanAttrs} />`;
    })
    // Convert any non-XML named HTML entities to numeric XML character references (or escape unknown)
    .replace(/&([a-zA-Z][a-zA-Z0-9]+);/g, (full, name: string) => {
      if (name === 'amp' || name === 'lt' || name === 'gt' || name === 'quot' || name === 'apos') {
        return full;
      }
      return HTML_ENTITY_NUMERIC_MAP[name] ?? `&amp;${name};`;
    })
    // Wrap tables in responsive container
    .replace(/<table([^>]*)>/gi, '<div class="table-wrap"><table$1>')
    .replace(/<\/table>/gi, '</table></div>');
}

function extractFencedCodeBlocks(
  text: string,
  codeFences: Array<{ token: string; lang: string; code: string }>,
  registerRawMask: (raw: string) => string,
): string {
  const lines = text.split('\n');
  const out: string[] = [];

  let active: {
    prefix: string;
    markerChar: '`' | '~';
    markerLen: number;
    isNested: boolean;
    lang: string;
    openingLine: string;
    bodyLines: string[];
  } | null = null;

  const flushFence = (closingLine?: string) => {
    if (!active) return;
    if (active.isNested) {
      const rawBlock = [
        active.openingLine,
        ...active.bodyLines,
        closingLine ?? `${active.prefix}${active.markerChar.repeat(active.markerLen)}`,
      ].join('\n');
      out.push(registerRawMask(rawBlock));
    } else {
      const token = `AI2EPUBCODEFENCE${codeFences.length}ENDTOKEN`;
      codeFences.push({
        token,
        lang: active.lang,
        code: active.bodyLines.join('\n'),
      });
      out.push('', token, '');
    }
    active = null;
  };

  for (const line of lines) {
    if (!active) {
      const openMatch = /^([ \t>]*)(`{3,}|~{3,})(.*)$/.exec(line);
      if (openMatch) {
        const prefix = openMatch[1];
        const marker = openMatch[2];
        const info = openMatch[3];
        const markerChar = marker[0] as '`' | '~';
        // CommonMark: backtick fence info string cannot contain backticks (prevents matching inline ```code```)
        if (!(markerChar === '`' && info.includes('`'))) {
          const isNested = prefix.includes('>') || prefix.length >= 2;
          const lang = (info.trim().split(/\s+/)[0] || '').toLowerCase();
          active = {
            prefix,
            markerChar,
            markerLen: marker.length,
            isNested,
            lang,
            openingLine: line,
            bodyLines: [],
          };
          continue;
        }
      }
      out.push(line);
    } else {
      const closeRe =
        active.markerChar === '`'
          ? /^[ \t>]*(`{3,})[ \t]*$/
          : /^[ \t>]*(~{3,})[ \t]*$/;
      const closeMatch = closeRe.exec(line);
      if (closeMatch && closeMatch[1].length >= active.markerLen) {
        flushFence(line);
      } else {
        active.bodyLines.push(line);
      }
    }
  }

  // Handle unclosed fence at EOF cleanly (e.g. from stopped/interrupted AI stream)
  if (active) {
    flushFence();
  }

  return out.join('\n');
}

function maskInlineCodeSpans(
  text: string,
  registerRawMask: (raw: string) => string,
): string {
  let out = '';
  let i = 0;
  const len = text.length;

  while (i < len) {
    if (text[i] === '`') {
      let tickCount = 0;
      while (i + tickCount < len && text[i + tickCount] === '`') {
        tickCount++;
      }
      const start = i;
      let search = i + tickCount;
      let closedAt = -1;

      while (search < len) {
        // Don't match inline code spans across paragraph breaks
        if (text[search] === '\n' && text[search + 1] === '\n') {
          break;
        }
        if (text[search] === '`') {
          let closeTicks = 0;
          while (search + closeTicks < len && text[search + closeTicks] === '`') {
            closeTicks++;
          }
          if (closeTicks === tickCount) {
            closedAt = search + closeTicks;
            break;
          }
          search += closeTicks;
          continue;
        }
        search++;
      }

      if (closedAt !== -1) {
        out += registerRawMask(text.slice(start, closedAt));
        i = closedAt;
        continue;
      }

      out += text.slice(start, start + tickCount);
      i = start + tickCount;
      continue;
    }

    out += text[i];
    i++;
  }

  return out;
}
