import { afterEach, describe, expect, it, vi } from 'vitest';
import { GeminiAdapter, geminiModelSortScore } from '@/core/providers/gemini-adapter';
import { ClaudeAdapter } from '@/core/providers/claude-adapter';
import {
  classifyHttpError,
  extractSuggestedReplacementModelId,
} from '@/core/providers/provider-adapter';

describe('Live Per-Key Model Discovery (Paginated models.list() Equivalent)', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('paginates all Gemini models.list() pages, preserves full raw names, filters non-chat endpoints, and sorts newest first', async () => {
    const requestedUrls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (!url.includes('pageToken=')) {
        return new Response(
          JSON.stringify({
            models: [
              {
                name: 'models/text-embedding-004',
                displayName: 'Text Embedding 004',
                supportedGenerationMethods: ['embedContent'],
              },
              {
                name: 'models/gemini-2.0-flash',
                displayName: 'Gemini 2.0 Flash',
                inputTokenLimit: 1048576,
                outputTokenLimit: 8192,
                supportedGenerationMethods: ['generateContent'],
              },
              {
                name: 'models/gemini-2.5-flash-preview-tts',
                displayName: 'Gemini 2.5 Flash TTS',
                supportedGenerationMethods: ['generateContent'],
              },
            ],
            nextPageToken: 'page_2_token',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response(
        JSON.stringify({
          models: [
            {
              name: 'models/gemini-3-flash-preview',
              displayName: 'Gemini 3 Flash',
              inputTokenLimit: 1048576,
              outputTokenLimit: 65536,
              supportedGenerationMethods: ['generateContent'],
              thinking: true,
            },
            {
              name: 'models/gemini-2.5-pro',
              displayName: 'Gemini 2.5 Pro',
              inputTokenLimit: 1048576,
              outputTokenLimit: 65536,
              supportedGenerationMethods: ['generateContent'],
              thinking: true,
            },
            {
              name: 'models/gemma-3-27b-it',
              displayName: 'Gemma 3 27B IT',
              inputTokenLimit: 131072,
              outputTokenLimit: 8192,
              supportedGenerationMethods: ['generateContent'],
            },
            {
              name: 'models/imagen-3.0-generate-002',
              displayName: 'Imagen 3',
              supportedGenerationMethods: ['predict'],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const adapter = new GeminiAdapter();
    const res = await adapter.validateAndDiscoverModels('AIza-test-pagination');

    expect(res.status).toBe('valid');
    expect(requestedUrls).toHaveLength(2);
    expect(requestedUrls[1]).toContain('pageToken=page_2_token');

    // Full raw models.list() output preserves EVERY model name from Google's API
    expect(res.rawModelNames).toEqual([
      'models/text-embedding-004',
      'models/gemini-2.0-flash',
      'models/gemini-2.5-flash-preview-tts',
      'models/gemini-3-flash-preview',
      'models/gemini-2.5-pro',
      'models/gemma-3-27b-it',
      'models/imagen-3.0-generate-002',
    ]);

    // Chat dropdown list excludes embeddings, imagen, and TTS while keeping all chat models sorted newest-first
    const chatIds = res.discoveredModels.map((m) => m.modelId);
    expect(chatIds).toEqual([
      'gemini-3-flash-preview',
      'gemini-2.5-pro',
      'gemini-2.0-flash',
      'gemma-3-27b-it',
    ]);
  });

  it('paginates Claude /v1/models across after_id cursors', async () => {
    const requestedUrls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (!url.includes('after_id=')) {
        return new Response(
          JSON.stringify({
            data: [{ id: 'claude-opus-4-6', display_name: 'Claude Opus 4.6' }],
            has_more: true,
            last_id: 'claude-opus-4-6',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          data: [{ id: 'claude-sonnet-4-6', display_name: 'Claude Sonnet 4.6' }],
          has_more: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const adapter = new ClaudeAdapter();
    const res = await adapter.validateAndDiscoverModels('sk-ant-test-pagination');
    expect(res.status).toBe('valid');
    expect(requestedUrls).toHaveLength(2);
    expect(requestedUrls[1]).toContain('after_id=claude-opus-4-6');
    expect(res.discoveredModels.map((m) => m.modelId)).toEqual([
      'claude-opus-4-6',
      'claude-sonnet-4-6',
    ]);
    expect(res.rawModelNames).toEqual(['claude-opus-4-6', 'claude-sonnet-4-6']);
  });

  it('classifies retired/404 models as model_unavailable and extracts suggested replacement model IDs', () => {
    const google404Body = JSON.stringify({
      error: {
        message:
          'This model models/gemini-2.5-pro is no longer available to new users. Please update your code to use models/gemini-3.0-flash for the latest features and improvements.',
      },
    });
    const err = classifyHttpError('Google Gemini', 404, google404Body);
    expect(err.code).toBe('model_unavailable');
    expect(err.suggestedReplacementModelId).toBe('gemini-3.0-flash');

    expect(
      extractSuggestedReplacementModelId('Model deprecated. Please use claude-sonnet-4-6 instead.'),
    ).toBe('claude-sonnet-4-6');
    expect(
      extractSuggestedReplacementModelId('Please switch to gpt-5 for better results.'),
    ).toBe('gpt-5');
  });

  it('dynamically sorts Gemini versions newest-first across 4.x, 3.x, 2.5, 2.0, and Gemma', () => {
    const unsorted = [
      'gemma-3-27b-it',
      'gemini-2.0-flash',
      'gemini-2.5-flash',
      'gemini-2.5-pro',
      'gemini-3.0-flash',
      'gemini-3.8-flash',
      'gemini-4.0-pro',
    ];
    const sorted = [...unsorted].sort(
      (a, b) => geminiModelSortScore(b) - geminiModelSortScore(a) || a.localeCompare(b),
    );
    expect(sorted).toEqual([
      'gemini-4.0-pro',
      'gemini-3.8-flash',
      'gemini-3.0-flash',
      'gemini-2.5-pro',
      'gemini-2.5-flash',
      'gemini-2.0-flash',
      'gemma-3-27b-it',
    ]);
  });
});
