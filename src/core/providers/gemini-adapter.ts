import {
  buildThinkingApiFragment,
  PROVIDERS,
  resolveDiscoveredModel,
} from '@/core/models/capability-registry';
import type { MessageUsageMetadata, ModelDefinition } from '@/core/types';
import {
  classifyHttpError,
  normalizeBaseUrl,
  ProviderError,
  type AccountValidationResult,
  type BuiltProviderHttpRequest,
  type ProviderAdapter,
  type ProviderChatRequest,
  type ProviderStreamChunk,
} from '@/core/providers/provider-adapter';
import { parseSseStream } from '@/core/providers/sse-parser';

export class GeminiAdapter implements ProviderAdapter {
  readonly providerId = 'gemini' as const;

  buildChatHttpRequest(request: ProviderChatRequest): BuiltProviderHttpRequest {
    const baseUrl = normalizeBaseUrl(request.baseUrl, PROVIDERS.gemini.defaultBaseUrl);
    const modelPath = request.model.modelId.startsWith('models/')
      ? request.model.modelId
      : `models/${request.model.modelId}`;
    const url = `${baseUrl}/${modelPath}:streamGenerateContent?alt=sse`;

    const thinkingApiFragment = buildThinkingApiFragment(
      'gemini',
      request.thinkingCapability,
      request.thinkingSelection,
    );

    const generationConfig: Record<string, unknown> = {};
    if (request.maxOutputTokens) {
      generationConfig.maxOutputTokens = request.maxOutputTokens;
    }
    if (thinkingApiFragment?.thinkingConfig) {
      generationConfig.thinkingConfig = thinkingApiFragment.thinkingConfig;
    }

    const body: Record<string, unknown> = {
      contents: request.messages.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      })),
    };

    if (request.systemPrompt?.trim()) {
      body.systemInstruction = {
        parts: [{ text: request.systemPrompt.trim() }],
      };
    }

    if (Object.keys(generationConfig).length > 0) {
      body.generationConfig = generationConfig;
    }

    return {
      url,
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': request.apiKey.trim(),
      },
      body,
      thinkingApiFragment,
    };
  }

  async streamChat(
    request: ProviderChatRequest,
    onChunk: (chunk: ProviderStreamChunk) => void,
  ): Promise<{
    fullText: string;
    reasoningSummary: string;
    usage?: MessageUsageMetadata;
    thinkingApiFragment: Record<string, unknown> | null;
  }> {
    const built = this.buildChatHttpRequest(request);
    let response: Response;
    try {
      response = await fetch(built.url, {
        method: 'POST',
        headers: built.headers,
        body: JSON.stringify(built.body),
        signal: request.signal,
      });
    } catch (err) {
      if (request.signal?.aborted) {
        throw new ProviderError({ message: 'Generation stopped by user.', code: 'aborted' });
      }
      throw new ProviderError({
        message: `Network error contacting Google Gemini: ${err instanceof Error ? err.message : String(err)}`,
        code: 'network',
      });
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw classifyHttpError(
        'Google Gemini',
        response.status,
        errText,
        response.headers.get('retry-after'),
      );
    }

    if (!response.body) {
      throw new ProviderError({
        message: 'Google Gemini returned an empty stream body.',
        code: 'provider_error',
      });
    }

    let fullText = '';
    let reasoningSummary = '';
    let usage: MessageUsageMetadata | undefined;

    for await (const sse of parseSseStream(response.body, request.signal)) {
      if (!sse.data || sse.data === '[DONE]') continue;
      try {
        const parsed = JSON.parse(sse.data) as {
          candidates?: Array<{
            content?: {
              parts?: Array<{ text?: string; thought?: boolean }>;
            };
            finishReason?: string;
          }>;
          usageMetadata?: {
            promptTokenCount?: number;
            candidatesTokenCount?: number;
            thoughtsTokenCount?: number;
            totalTokenCount?: number;
          };
        };

        const parts = parsed.candidates?.[0]?.content?.parts ?? [];
        for (const part of parts) {
          if (!part.text) continue;
          if (part.thought) {
            reasoningSummary += part.text;
            onChunk({ reasoningSummaryDelta: part.text });
          } else {
            fullText += part.text;
            onChunk({ textDelta: part.text });
          }
        }

        if (parsed.usageMetadata) {
          usage = {
            inputTokens: parsed.usageMetadata.promptTokenCount,
            outputTokens: parsed.usageMetadata.candidatesTokenCount,
            reasoningTokens: parsed.usageMetadata.thoughtsTokenCount,
            totalTokens: parsed.usageMetadata.totalTokenCount,
          };
          onChunk({ usage, finishReason: parsed.candidates?.[0]?.finishReason });
        }
      } catch {
        // Ignore non-JSON keepalive lines
      }
    }

    return {
      fullText,
      reasoningSummary,
      usage,
      thinkingApiFragment: built.thinkingApiFragment,
    };
  }

  async validateAndDiscoverModels(
    apiKey: string,
    baseUrl?: string,
    signal?: AbortSignal,
  ): Promise<AccountValidationResult> {
    const resolvedBase = normalizeBaseUrl(baseUrl, PROVIDERS.gemini.defaultBaseUrl);
    try {
      const response = await fetch(`${resolvedBase}/models?pageSize=100`, {
        method: 'GET',
        headers: {
          'x-goog-api-key': apiKey.trim(),
        },
        signal,
      });

      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        const classified = classifyHttpError(
          'Google Gemini',
          response.status,
          errText,
          response.headers.get('retry-after'),
        );
        return {
          status: classified.code === 'rate_limit' ? 'rate_limited' : 'invalid',
          message: classified.message,
          discoveredModels: [],
        };
      }

      const json = (await response.json()) as {
        models?: Array<{
          name?: string;
          displayName?: string;
          description?: string;
          inputTokenLimit?: number;
          outputTokenLimit?: number;
          supportedGenerationMethods?: string[];
          thinking?: boolean;
        }>;
      };

      const discovered: ModelDefinition[] = [];
      for (const m of json.models ?? []) {
        const methods = m.supportedGenerationMethods ?? [];
        if (methods.length > 0 && !methods.includes('generateContent')) continue;
        const cleanId = (m.name || '').replace(/^models\//, '');
        if (!cleanId || !cleanId.includes('gemini')) continue;
        discovered.push(
          resolveDiscoveredModel('gemini', cleanId, 'discovered', {
            displayName: m.displayName,
            description: m.description,
            contextWindow: m.inputTokenLimit,
            maxOutputTokens: m.outputTokenLimit,
            geminiThinkingFlag: m.thinking,
          }),
        );
      }

      return {
        status: 'valid',
        message: `Key verified. Discovered ${discovered.length} Gemini chat models.`,
        discoveredModels: discovered,
      };
    } catch (err) {
      return {
        status: 'network_error',
        message: `Network error verifying Gemini key: ${err instanceof Error ? err.message : String(err)}`,
        discoveredModels: [],
      };
    }
  }
}
