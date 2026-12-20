import { describe, it, expect } from 'vitest';
import { zlibSync } from 'fflate';
import {
  extractTextFromPdfBytes,
  formatMessageTextWithFileAttachments,
  parseDataUrl,
} from '@/core/chat/attachment-processor';
import { splitTextForSpeech } from '@/platform/web/web-tts';
import { GeminiAdapter } from '@/core/providers/gemini-adapter';
import { ClaudeAdapter } from '@/core/providers/claude-adapter';
import { OpenAiAdapter } from '@/core/providers/openai-adapter';
import { OpenRouterAdapter } from '@/core/providers/openrouter-adapter';
import { BUILTIN_MODELS, UNSUPPORTED_THINKING } from '@/core/models/capability-registry';
import type { ChatAttachment } from '@/core/types';

// Valid 1x1 PNG data URL
const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const TINY_PNG_URL = `data:image/png;base64,${TINY_PNG_B64}`;

describe('Multimodal Attachments, PDF Extraction & Read-Aloud TTS (v2.2.0)', () => {
  it('parses image data URLs and formats text/PDF attachments cleanly', () => {
    const parsed = parseDataUrl(TINY_PNG_URL);
    expect(parsed).toEqual({ mimeType: 'image/png', base64: TINY_PNG_B64 });

    const textAtt: ChatAttachment = {
      id: 'att_1',
      kind: 'text_file',
      name: 'config.ts',
      mimeType: 'text/typescript',
      extractedText: 'export const PORT = 8080;',
      sizeBytes: 25,
    };
    const formatted = formatMessageTextWithFileAttachments('Review this file:', [textAtt]);
    expect(formatted).toContain('Review this file:');
    expect(formatted).toContain('[Attached File: config.ts]');
    expect(formatted).toContain('export const PORT = 8080;');
  });

  it('extracts text from both plain and FlateDecode-compressed PDF streams offline', () => {
    // 1. Plain PDF stream
    const plainPdf = new TextEncoder().encode(
      '%PDF-1.4\n1 0 obj\n<< /Length 44 >>\nstream\nBT /F1 12 Tf (Hello EPUB World) Tj ET\nendstream\nendobj\n%%EOF',
    );
    expect(extractTextFromPdfBytes(plainPdf)).toContain('Hello EPUB World');

    // 2. FlateDecode compressed stream
    const innerStream = new TextEncoder().encode(
      'BT /F1 12 Tf [(Compressed) -180 (PDF) -180 (Notes)] TJ ET',
    );
    const compressed = zlibSync(innerStream);
    const prefix = new TextEncoder().encode(
      `%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n`,
    );
    const suffix = new TextEncoder().encode('\nendstream\nendobj\n%%EOF');
    const combined = new Uint8Array(prefix.length + compressed.length + suffix.length);
    combined.set(prefix, 0);
    combined.set(compressed, prefix.length);
    combined.set(suffix, prefix.length + compressed.length);

    const extracted = extractTextFromPdfBytes(combined);
    expect(extracted).toContain('Compressed PDF Notes');
  });

  it('maps image attachments natively across Gemini, Claude, OpenAI, and OpenRouter HTTP payloads', () => {
    const imgAtt: ChatAttachment = {
      id: 'att_img',
      kind: 'image',
      name: 'diagram.png',
      mimeType: 'image/png',
      dataUrl: TINY_PNG_URL,
      sizeBytes: 68,
    };

    const geminiModel = BUILTIN_MODELS.find((m) => m.providerId === 'gemini')!;
    const geminiReq = new GeminiAdapter().buildChatHttpRequest({
      apiKey: 'AIza-test',
      model: geminiModel,
      messages: [{ role: 'user', content: 'Analyze diagram', attachments: [imgAtt] }],
      thinkingCapability: UNSUPPORTED_THINKING,
    });
    const gemParts = (geminiReq.body.contents as Array<{ parts: unknown[] }>)[0].parts;
    expect(gemParts).toContainEqual({ text: 'Analyze diagram' });
    expect(gemParts).toContainEqual({
      inlineData: { mimeType: 'image/png', data: TINY_PNG_B64 },
    });

    const claudeModel = BUILTIN_MODELS.find((m) => m.providerId === 'claude')!;
    const claudeReq = new ClaudeAdapter().buildChatHttpRequest({
      apiKey: 'sk-ant-test',
      model: claudeModel,
      messages: [{ role: 'user', content: 'Analyze diagram', attachments: [imgAtt] }],
      thinkingCapability: UNSUPPORTED_THINKING,
    });
    const claudeContent = (claudeReq.body.messages as Array<{ content: unknown[] }>)[0].content;
    expect(claudeContent).toContainEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: TINY_PNG_B64 },
    });

    const openaiModel = BUILTIN_MODELS.find((m) => m.providerId === 'openai')!;
    const openaiReq = new OpenAiAdapter().buildChatHttpRequest({
      apiKey: 'sk-openai-test',
      model: openaiModel,
      messages: [{ role: 'user', content: 'Analyze diagram', attachments: [imgAtt] }],
      thinkingCapability: UNSUPPORTED_THINKING,
    });
    const openaiContent = (openaiReq.body.input as Array<{ content: unknown[] }>)[0].content;
    expect(openaiContent).toContainEqual({ type: 'input_image', image_url: TINY_PNG_URL });

    const openrouterModel = BUILTIN_MODELS.find((m) => m.providerId === 'openrouter')!;
    const openrouterReq = new OpenRouterAdapter().buildChatHttpRequest({
      apiKey: 'sk-or-test',
      model: openrouterModel,
      messages: [{ role: 'user', content: 'Analyze diagram', attachments: [imgAtt] }],
      thinkingCapability: UNSUPPORTED_THINKING,
    });
    const orContent = (openrouterReq.body.messages as Array<{ content: unknown[] }>)[0].content;
    expect(orContent).toContainEqual({
      type: 'image_url',
      image_url: { url: TINY_PNG_URL },
    });
  });

  it('splits long text cleanly into sentence chunks for cross-browser SpeechSynthesis', () => {
    const longText = Array.from(
      { length: 12 },
      (_, i) => `Sentence number ${i + 1} explains an important distributed systems invariant.`,
    ).join(' ');
    const chunks = splitTextForSpeech(longText, 180);
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(180);
    }
    expect(chunks.join(' ')).toBe(longText);
  });
});
