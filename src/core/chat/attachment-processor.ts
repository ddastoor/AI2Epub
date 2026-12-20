import { unzlibSync } from 'fflate';
import type { ChatAttachment } from '@/core/types';
import { createId } from '@/core/utils/ids';

const MAX_TEXT_CHARS = 60_000;
const MAX_IMAGE_DIMENSION = 1600;

export function parseDataUrl(dataUrl: string): { mimeType: string; base64: string } | null {
  const match = /^data:([^;]+);base64,(.+)$/s.exec(dataUrl.trim());
  if (!match) return null;
  return { mimeType: match[1].toLowerCase(), base64: match[2].replace(/\s+/g, '') };
}

export function base64ToUint8Array(base64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(base64, 'base64'));
  }
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * Formats user message prose alongside any extracted text/PDF attachments so every AI provider
 * receives full context from attached code/markdown/text/PDF files while keeping UI bubbles clean.
 */
export function formatMessageTextWithFileAttachments(
  baseText: string,
  attachments?: ChatAttachment[],
): string {
  const textFiles = (attachments ?? []).filter(
    (a) => (a.kind === 'text_file' || a.kind === 'pdf_text') && a.extractedText?.trim(),
  );
  if (textFiles.length === 0) return baseText;

  const blocks = textFiles.map((f) => {
    const label = f.kind === 'pdf_text' ? 'Attached PDF Text' : 'Attached File';
    return `[${label}: ${f.name}]\n\`\`\`\n${f.extractedText!.trim()}\n\`\`\``;
  });

  return baseText.trim()
    ? `${baseText.trim()}\n\n${blocks.join('\n\n')}`
    : blocks.join('\n\n');
}

/**
 * Lightweight, zero-worker, 100% offline PDF text extractor supporting both plain PDF streams
 * and FlateDecode-compressed streams (via `fflate`).
 */
export function extractTextFromPdfBytes(pdfBytes: Uint8Array): string {
  // Decode as latin1 so raw stream byte offsets stay 1:1 with string indices
  let raw = '';
  const chunkSize = 32_768;
  for (let i = 0; i < pdfBytes.length; i += chunkSize) {
    raw += String.fromCharCode(...pdfBytes.subarray(i, Math.min(pdfBytes.length, i + chunkSize)));
  }

  const textChunks: string[] = [];
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;

  while ((match = streamRegex.exec(raw)) !== null) {
    const streamBody = match[1];
    const headerSlice = raw.slice(Math.max(0, match.index - 240), match.index);
    let content = streamBody;

    if (/\/FlateDecode\b/.test(headerSlice)) {
      try {
        const compressed = new Uint8Array(streamBody.length);
        for (let i = 0; i < streamBody.length; i++) {
          compressed[i] = streamBody.charCodeAt(i) & 0xff;
        }
        const inflated = unzlibSync(compressed);
        content = new TextDecoder('latin1').decode(inflated);
      } catch {
        continue;
      }
    }

    const extracted = extractPdfTextOperators(content);
    if (extracted) {
      textChunks.push(extracted);
    }
  }

  // Fallback for uncompressed inline content outside stream markers
  if (textChunks.length === 0) {
    const direct = extractPdfTextOperators(raw);
    if (direct) textChunks.push(direct);
  }

  return textChunks
    .join('\n\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_TEXT_CHARS);
}

function unescapePdfLiteral(str: string): string {
  return str
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\b/g, '\b')
    .replace(/\\f/g, '\f')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\')
    .replace(/\\([0-7]{1,3})/g, (_m, oct: string) => String.fromCharCode(parseInt(oct, 8)));
}

function decodePdfHex(hex: string): string {
  const clean = hex.replace(/\s+/g, '');
  if (!clean) return '';
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  // Detect UTF-16BE BOM (FEFF)
  if (padded.toUpperCase().startsWith('FEFF') && padded.length >= 8) {
    let out = '';
    for (let i = 4; i + 3 < padded.length; i += 4) {
      out += String.fromCharCode(parseInt(padded.slice(i, i + 4), 16));
    }
    return out;
  }
  let out = '';
  for (let i = 0; i + 1 < padded.length; i += 2) {
    const code = parseInt(padded.slice(i, i + 2), 16);
    if (code >= 32 && code <= 126) out += String.fromCharCode(code);
    else if (code === 10 || code === 13) out += '\n';
  }
  return out;
}

function extractPdfTextOperators(streamText: string): string {
  const btBlocks = streamText.match(/BT[\s\S]*?ET/g);
  if (!btBlocks) return '';

  const lines: string[] = [];
  for (const block of btBlocks) {
    const parts: string[] = [];
    // Match TJ arrays `[ (Hello) -120 (World) ] TJ` and single `(Hello) Tj` / `<4865> Tj`
    const opRe = /\[((?:[^[\]]|\\\])*?)\]\s*TJ|\(((?:\\.|[^\\()])*)\)\s*(?:Tj|'|"|\*)|<([0-9a-fA-F\s]+)>\s*Tj/g;
    let m: RegExpExecArray | null;
    while ((m = opRe.exec(block)) !== null) {
      if (m[1] !== undefined) {
        const inner = m[1];
        const segRe = /\(((?:\\.|[^\\()])*)\)|<([0-9a-fA-F\s]+)>|(-?\d+(?:\.\d+)?)/g;
        let sm: RegExpExecArray | null;
        while ((sm = segRe.exec(inner)) !== null) {
          if (sm[1] !== undefined) parts.push(unescapePdfLiteral(sm[1]));
          else if (sm[2] !== undefined) parts.push(decodePdfHex(sm[2]));
          else if (sm[3] !== undefined && Number(sm[3]) < -140) parts.push(' ');
        }
      } else if (m[2] !== undefined) {
        parts.push(unescapePdfLiteral(m[2]));
      } else if (m[3] !== undefined) {
        parts.push(decodePdfHex(m[3]));
      }
    }
    const line = parts.join('').replace(/\s+/g, ' ').trim();
    if (line && /[a-zA-Z0-9]/.test(line)) {
      lines.push(line);
    }
  }
  return lines.join('\n').trim();
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

async function optimizeImageDataUrl(rawDataUrl: string, mimeType: string): Promise<{ dataUrl: string; mimeType: string }> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return { dataUrl: rawDataUrl, mimeType };
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = Math.max(img.width, img.height);
        if (maxDim <= MAX_IMAGE_DIMENSION && rawDataUrl.length < 750_000) {
          resolve({ dataUrl: rawDataUrl, mimeType });
          return;
        }
        const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(1, maxDim));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ dataUrl: rawDataUrl, mimeType });
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const outMime = mimeType === 'image/png' ? 'image/png' : 'image/jpeg';
        const outDataUrl = canvas.toDataURL(outMime, 0.86);
        resolve({ dataUrl: outDataUrl, mimeType: outMime });
      } catch {
        resolve({ dataUrl: rawDataUrl, mimeType });
      }
    };
    img.onerror = () => resolve({ dataUrl: rawDataUrl, mimeType });
    img.src = rawDataUrl;
  });
}

/**
 * Processes an uploaded browser/mobile File into a local-first ChatAttachment
 * ready for multimodal AI providers and EPUB 3 embedding.
 */
export async function processAttachmentFile(file: File): Promise<ChatAttachment> {
  const mime = (file.type || '').toLowerCase();
  const lowerName = file.name.toLowerCase();

  if (
    mime.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif)$/i.test(lowerName)
  ) {
    const rawDataUrl = await readFileAsDataUrl(file);
    const normalizedMime = mime.startsWith('image/')
      ? mime === 'image/jpg'
        ? 'image/jpeg'
        : mime
      : lowerName.endsWith('.png')
        ? 'image/png'
        : lowerName.endsWith('.webp')
          ? 'image/webp'
          : 'image/jpeg';
    const optimized = await optimizeImageDataUrl(rawDataUrl, normalizedMime);
    return {
      id: createId('att'),
      kind: 'image',
      name: file.name,
      mimeType: optimized.mimeType,
      dataUrl: optimized.dataUrl,
      sizeBytes: file.size,
    };
  }

  if (mime === 'application/pdf' || lowerName.endsWith('.pdf')) {
    const buf = await file.arrayBuffer();
    const extracted = extractTextFromPdfBytes(new Uint8Array(buf));
    return {
      id: createId('att'),
      kind: 'pdf_text',
      name: file.name,
      mimeType: 'application/pdf',
      extractedText:
        extracted ||
        '(No selectable text layer detected in this PDF — if it is a scanned document, attach a screenshot/image instead.)',
      sizeBytes: file.size,
    };
  }

  // Code, Markdown, CSV, JSON, XML, TXT
  const rawText = await file.text();
  const trimmed =
    rawText.length > MAX_TEXT_CHARS
      ? `${rawText.slice(0, MAX_TEXT_CHARS)}\n\n... [Truncated at ${MAX_TEXT_CHARS.toLocaleString()} characters]`
      : rawText;

  return {
    id: createId('att'),
    kind: 'text_file',
    name: file.name,
    mimeType: mime || 'text/plain',
    extractedText: trimmed,
    sizeBytes: file.size,
  };
}
