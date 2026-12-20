import { zlibSync } from 'fflate';
import { mathjax } from 'mathjax-full/js/mathjax.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import { SVG } from 'mathjax-full/js/output/svg.js';
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js';
import { AllPackages } from 'mathjax-full/js/input/tex/AllPackages.js';
import type { EpubCoverTemplate } from '@/core/types';
import { base64ToBytes, bytesToBase64 } from '@/core/utils/crypto';
import { crc32 } from '@/core/epub/zip-writer';

// Initialize MathJax pure-path SVG converter once (works synchronously in Browser, Android WebView, and Node!)
const mjAdaptor = liteAdaptor();
RegisterHTMLHandler(mjAdaptor);
const texInput = new TeX({ packages: AllPackages });
const svgOutput = new SVG({ fontCache: 'none' });
const mjDocument = mathjax.document('', {
  InputJax: texInput,
  OutputJax: svgOutput,
});

export interface RenderedVisualAsset {
  filename: string; // e.g., "images/visual-001.svg" or "images/visual-001.png"
  mediaType: 'image/svg+xml' | 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
  bytes: Uint8Array;
  altText: string;
  isBlock: boolean;
}

/**
 * Renders a LaTeX expression to a standalone pure-path SVG image (no <foreignObject>, no external fonts).
 * If conversion fails or produces empty output, falls back to a crisp pure-SVG rendered text card
 * placed vertically on its own block line so Kindle and Kobo never display broken markup.
 */
export function renderMathToVisualAsset(
  latex: string,
  displayMode: boolean,
  assetIndex: number,
): RenderedVisualAsset {
  const cleanTex = latex.trim();
  const padded = String(assetIndex).padStart(4, '0');
  const filename = `images/math-${padded}.svg`;
  const encoder = new TextEncoder();

  try {
    const node = mjDocument.convert(cleanTex, { display: displayMode });
    const rawHtml = mjAdaptor.innerHTML(node);
    const svgMatch = /<svg[\s\S]*<\/svg>/i.exec(rawHtml);
    if (svgMatch) {
      let svgText = svgMatch[0]
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
        .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');

      // If MathJax flagged a TeX syntax error (<g data-mml-node="merror">), prefer crisp readable fallback card
      if (!svgText.includes('data-mml-node="merror"')) {
        // Ensure explicit xmlns and clean e-ink-friendly black stroke/fill inheritance
        if (!svgText.includes('xmlns=')) {
          svgText = svgText.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
        }
        svgText = svgText.replace(/currentColor/g, '#111111');
        const standaloneSvg = `<?xml version="1.0" encoding="UTF-8"?>\n${svgText}`;

        // Verify strict XML well-formedness when DOMParser is available before accepting SVG
        let svgValid = true;
        if (typeof DOMParser !== 'undefined') {
          const parsed = new DOMParser().parseFromString(standaloneSvg, 'application/xml');
          if (parsed.getElementsByTagName('parsererror').length > 0) {
            svgValid = false;
          }
        }

        if (svgValid) {
          return {
            filename,
            mediaType: 'image/svg+xml',
            bytes: encoder.encode(standaloneSvg),
            altText: cleanTex,
            isBlock: displayMode,
          };
        }
      }
    }
  } catch {
    // Fall through to guaranteed block visual image fallback
  }

  return renderFallbackTextBlockImage(
    cleanTex,
    'Equation',
    `images/visual-${padded}.svg`,
  );
}

/**
 * Guaranteed vertical-next-line visual fallback renderer:
 * Converts complex visual content (unparseable math, Mermaid diagrams, ASCII charts, or
 * ultra-wide tables that would break narrow Kindle/Kobo e-ink screens) into a crisp,
 * self-contained vector SVG image placed vertically on its own line with full alt text.
 */
export function renderFallbackTextBlockImage(
  rawText: string,
  badgeLabel: string,
  filename: string,
): RenderedVisualAsset {
  const encoder = new TextEncoder();
  const lines = wrapTextLines(rawText.replace(/\r\n/g, '\n'), 74).slice(0, 48);
  const lineHeight = 20;
  const paddingX = 24;
  const paddingY = 24;
  const headerH = 26;
  const width = 760;
  const height = Math.max(96, paddingY * 2 + headerH + lines.length * lineHeight);

  const escapedLines = lines
    .map((line, idx) => {
      const y = paddingY + headerH + (idx + 1) * lineHeight - 4;
      return `<text x="${paddingX}" y="${y}" font-family="monospace, 'DejaVu Sans Mono', 'Courier New'" font-size="13.5" fill="#18181b">${xmlEscape(line)}</text>`;
    })
    .join('\n  ');

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="8" fill="#f8fafc" stroke="#94a3b8" stroke-width="1.5"/>
  <rect x="1" y="1" width="${width - 2}" height="${headerH + 8}" rx="8" fill="#e2e8f0"/>
  <text x="${paddingX}" y="${headerH - 2}" font-family="sans-serif" font-size="12" font-weight="700" fill="#334155">${xmlEscape(badgeLabel.toUpperCase())}</text>
  ${escapedLines}
</svg>`;

  return {
    filename,
    mediaType: 'image/svg+xml',
    bytes: encoder.encode(svg),
    altText: `${badgeLabel}: ${rawText.slice(0, 300)}`,
    isBlock: true,
  };
}

/**
 * Renders an ultra-wide Markdown table (> 5 columns) into a clean self-contained SVG image
 * placed vertically on its own line so narrow e-ink screens never crush columns into 1-char strips.
 */
export function renderWideTableToVisualAsset(
  headers: string[],
  rows: string[][],
  assetIndex: number,
): RenderedVisualAsset {
  const encoder = new TextEncoder();
  const padded = String(assetIndex).padStart(4, '0');
  const filename = `images/table-${padded}.svg`;
  const colCount = Math.max(1, headers.length);
  const colWidth = Math.max(110, Math.min(180, Math.floor(920 / colCount)));
  const width = colWidth * colCount + 24;
  const rowHeight = 32;
  const maxRows = rows.slice(0, 40);
  const height = (maxRows.length + 1) * rowHeight + 24;

  const cellElements: string[] = [];
  // Header row
  headers.forEach((h, cIdx) => {
    const x = 12 + cIdx * colWidth;
    cellElements.push(
      `<rect x="${x}" y="12" width="${colWidth}" height="${rowHeight}" fill="#e2e8f0" stroke="#94a3b8" stroke-width="1"/>`,
      `<text x="${x + 8}" y="${12 + 21}" font-family="sans-serif" font-size="12" font-weight="700" fill="#0f172a">${xmlEscape(truncateCell(h, Math.floor(colWidth / 8)))}</text>`,
    );
  });

  // Data rows
  maxRows.forEach((row, rIdx) => {
    const y = 12 + (rIdx + 1) * rowHeight;
    const fill = rIdx % 2 === 0 ? '#ffffff' : '#f8fafc';
    for (let cIdx = 0; cIdx < colCount; cIdx++) {
      const x = 12 + cIdx * colWidth;
      const val = row[cIdx] ?? '';
      cellElements.push(
        `<rect x="${x}" y="${y}" width="${colWidth}" height="${rowHeight}" fill="${fill}" stroke="#cbd5e1" stroke-width="1"/>`,
        `<text x="${x + 8}" y="${y + 21}" font-family="sans-serif" font-size="11.5" fill="#1e293b">${xmlEscape(truncateCell(val, Math.floor(colWidth / 7.5)))}</text>`,
      );
    }
  });

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"/>
  ${cellElements.join('\n  ')}
</svg>`;

  const altSummary = `Table (${headers.join(', ')}) with ${rows.length} rows`;
  return {
    filename,
    mediaType: 'image/svg+xml',
    bytes: encoder.encode(svg),
    altText: altSummary,
    isBlock: true,
  };
}

function truncateCell(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(3, maxChars - 1))}…`;
}

function wrapTextLines(text: string, maxCols: number): string[] {
  const out: string[] = [];
  for (const rawLine of text.split('\n')) {
    if (rawLine.length <= maxCols) {
      out.push(rawLine);
    } else {
      for (let i = 0; i < rawLine.length; i += maxCols) {
        out.push(rawLine.slice(i, i + maxCols));
      }
    }
  }
  return out.length > 0 ? out : [' '];
}

export function xmlEscape(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ==================== 1600x2400 PNG COVER GENERATOR ====================

interface CoverPalette {
  bgTop: string;
  bgBottom: string;
  accent: string;
  titleColor: string;
  subtitleColor: string;
  borderColor: string;
  rgbTop: [number, number, number];
  rgbBottom: [number, number, number];
  rgbAccent: [number, number, number];
}

const COVER_PALETTES: Record<Exclude<EpubCoverTemplate, 'custom_image'>, CoverPalette> = {
  editorial_classic: {
    bgTop: '#f8f5ef',
    bgBottom: '#ebe4d6',
    accent: '#4338ca',
    titleColor: '#18181b',
    subtitleColor: '#4b5563',
    borderColor: '#cbd5e1',
    rgbTop: [248, 245, 239],
    rgbBottom: [235, 228, 214],
    rgbAccent: [67, 56, 202],
  },
  midnight_slate: {
    bgTop: '#0f172a',
    bgBottom: '#1e293b',
    accent: '#818cf8',
    titleColor: '#f8fafc',
    subtitleColor: '#cbd5e1',
    borderColor: '#334155',
    rgbTop: [15, 23, 42],
    rgbBottom: [30, 41, 59],
    rgbAccent: [129, 140, 248],
  },
  warm_linen: {
    bgTop: '#fdf8f3',
    bgBottom: '#f2e6d8',
    accent: '#b45309',
    titleColor: '#292524',
    subtitleColor: '#57534e',
    borderColor: '#d6c7b2',
    rgbTop: [253, 248, 243],
    rgbBottom: [242, 230, 216],
    rgbAccent: [180, 83, 9],
  },
  botanical_ink: {
    bgTop: '#0d2622',
    bgBottom: '#163b34',
    accent: '#34d399',
    titleColor: '#ecfdf5',
    subtitleColor: '#a7f3d0',
    borderColor: '#255c51',
    rgbTop: [13, 38, 34],
    rgbBottom: [22, 59, 52],
    rgbAccent: [52, 211, 153],
  },
};

export interface CoverRenderOptions {
  template: EpubCoverTemplate;
  title: string;
  subtitle?: string;
  author: string;
  editionName?: string;
  customCoverDataUrl?: string;
}

/**
 * Generates a real PNG cover image (1600x2400 in Browser/Android via HTML5 Canvas,
 * or deterministic valid PNG bytes in headless Node tests) for universal Kindle/Kobo cover display.
 */
export function generateCoverPng(options: CoverRenderOptions): {
  bytes: Uint8Array;
  dataUrl: string;
} {
  // Handle user-uploaded custom cover PNG/JPEG data URL
  if (options.template === 'custom_image' && options.customCoverDataUrl) {
    const pngMatch = /^data:image\/png;base64,(.+)$/.exec(options.customCoverDataUrl);
    if (pngMatch) {
      const bytes = base64ToBytes(pngMatch[1]);
      return { bytes, dataUrl: options.customCoverDataUrl };
    }
  }

  const templateKey: Exclude<EpubCoverTemplate, 'custom_image'> =
    options.template === 'custom_image' ? 'editorial_classic' : options.template;
  const palette = COVER_PALETTES[templateKey];

  // Try HTML5 Canvas in browser / Android WebView for crisp typographic 1600x2400 cover
  if (typeof document !== 'undefined') {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1600;
      canvas.height = 2400;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const grad = ctx.createLinearGradient(0, 0, 0, 2400);
        grad.addColorStop(0, palette.bgTop);
        grad.addColorStop(1, palette.bgBottom);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 1600, 2400);

        // Editorial frame border
        ctx.strokeStyle = palette.borderColor;
        ctx.lineWidth = 6;
        ctx.strokeRect(90, 90, 1420, 2220);

        // Accent band
        ctx.fillStyle = palette.accent;
        ctx.fillRect(150, 220, 160, 14);

        // Edition label
        ctx.fillStyle = palette.accent;
        ctx.font = '600 40px sans-serif';
        ctx.fillText((options.editionName || 'AI-TO-EPUB EDITION').toUpperCase().slice(0, 42), 150, 310);

        // Wrapped Title
        ctx.fillStyle = palette.titleColor;
        ctx.font = '700 116px Georgia, serif';
        const titleLines = wrapCanvasText(ctx, options.title || 'AI Conversation', 1280).slice(0, 6);
        let y = 520;
        for (const line of titleLines) {
          ctx.fillText(line, 150, y);
          y += 142;
        }

        // Subtitle
        if (options.subtitle?.trim()) {
          ctx.fillStyle = palette.subtitleColor;
          ctx.font = '400 54px Georgia, serif';
          const subLines = wrapCanvasText(ctx, options.subtitle.trim(), 1260).slice(0, 4);
          y += 40;
          for (const line of subLines) {
            ctx.fillText(line, 150, y);
            y += 74;
          }
        }

        // Bottom rule + Author
        ctx.fillStyle = palette.accent;
        ctx.fillRect(150, 2040, 1300, 4);

        ctx.fillStyle = palette.titleColor;
        ctx.font = '600 52px sans-serif';
        ctx.fillText(options.author || 'Personal Archive', 150, 2135);

        ctx.fillStyle = palette.subtitleColor;
        ctx.font = '400 36px sans-serif';
        ctx.fillText('Published with AI-to-EPUB · Universal EPUB 3', 150, 2210);

        const dataUrl = canvas.toDataURL('image/png');
        const b64 = dataUrl.split(',')[1];
        if (b64 && b64.length > 100) {
          return { bytes: base64ToBytes(b64), dataUrl };
        }
      }
    } catch {
      // Fallback to pure-JS PNG encoder (e.g. jsdom / Node)
    }
  }

  // Deterministic pure-JS valid PNG cover generator (600x900 2:3 ratio) for headless Node tests
  const pngBytes = createPureJsGradientCoverPng(600, 900, palette);
  return {
    bytes: pngBytes,
    dataUrl: `data:image/png;base64,${bytesToBase64(pngBytes)}`,
  };
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function createPureJsGradientCoverPng(width: number, height: number, palette: CoverPalette): Uint8Array {
  const raw = new Uint8Array(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 3);
    raw[rowStart] = 0; // Filter type 0 (None)
    const t = y / Math.max(1, height - 1);
    const r = Math.round(palette.rgbTop[0] + (palette.rgbBottom[0] - palette.rgbTop[0]) * t);
    const g = Math.round(palette.rgbTop[1] + (palette.rgbBottom[1] - palette.rgbTop[1]) * t);
    const b = Math.round(palette.rgbTop[2] + (palette.rgbBottom[2] - palette.rgbTop[2]) * t);

    const isAccentBand = y >= 90 && y <= 112;
    const isFrameY = y === 36 || y === height - 37;

    for (let x = 0; x < width; x++) {
      const idx = rowStart + 1 + x * 3;
      const isFrameX = (x === 36 || x === width - 37) && y >= 36 && y <= height - 37;
      if (isAccentBand && x >= 60 && x <= 260) {
        raw[idx] = palette.rgbAccent[0];
        raw[idx + 1] = palette.rgbAccent[1];
        raw[idx + 2] = palette.rgbAccent[2];
      } else if ((isFrameY && x >= 36 && x <= width - 37) || isFrameX) {
        raw[idx] = palette.rgbAccent[0];
        raw[idx + 1] = palette.rgbAccent[1];
        raw[idx + 2] = palette.rgbAccent[2];
      } else {
        raw[idx] = r;
        raw[idx + 1] = g;
        raw[idx + 2] = b;
      }
    }
  }

  const compressed = zlibSync(raw, { level: 6 });
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdrData = new Uint8Array(13);
  const ihdrView = new DataView(ihdrData.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 2; // RGB color type
  ihdrData[10] = 0;
  ihdrData[11] = 0;
  ihdrData[12] = 0;

  const ihdr = makePngChunk('IHDR', ihdrData);
  const idat = makePngChunk('IDAT', compressed);
  const iend = makePngChunk('IEND', new Uint8Array(0));

  const out = new Uint8Array(sig.length + ihdr.length + idat.length + iend.length);
  let pos = 0;
  for (const part of [sig, ihdr, idat, iend]) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(data, 8);
  const checksum = crc32(out.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, checksum, false);
  return out;
}
