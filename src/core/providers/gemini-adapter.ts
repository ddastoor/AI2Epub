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
import {
  formatMessageTextWithFileAttachments,
  parseDataUrl,
} from '@/core/chat/attachment-processor';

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
      contents: request.messages.map((m) => {
        const text = formatMessageTextWithFileAttachments(m.content, m.attachments);
        const parts: Array<Record<string, unknown>> = [];
        if (text) {
          parts.push({ text });
        }
        for (const att of m.attachments ?? []) {
          if (att.kind === 'image' && att.dataUrl) {
            const parsed = parseDataUrl(att.dataUrl);
            if (parsed) {
              parts.push({
                inlineData: {
                  mimeType: parsed.mimeType,
                  data: parsed.base64,
                },
              });
            }
          }
        }
        if (parts.length === 0) {
          parts.push({ text: '' });
        }
        return {
          role: m.role === 'assistant' ? 'model' : 'user',
          parts,
        };
      }),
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
      const rawModelNames: string[] = [];
      const seenRaw = new Set<string>();
      const seenClean = new Set<string>();
      const discovered: ModelDefinition[] = [];

      // Exclude non-chat specialized endpoints (embeddings, Imagen, Veo, TTS, native audio, image-gen-only)
      const nonChatPattern =
        /(embedding|imagen|veo|^aqa$|aqa-|tts|native-audio|-audio-|image-generation|flash-image|pro-image|robotics|computer-use|bisection|pro-vision|vision-001)/i;

      let pageToken: string | undefined;
      let pagesFetched = 0;
      const MAX_PAGES = 10;

      // Full paginated equivalent of Python `for model in client.models.list():`
      do {
        const query = pageToken
          ? `pageSize=100&pageToken=${encodeURIComponent(pageToken)}`
          : 'pageSize=100';
        const response = await fetch(`${resolvedBase}/models?${query}`, {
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
          nextPageToken?: string;
        };

        for (const m of json.models ?? []) {
          const rawName = (m.name || '').trim();
          if (rawName && !seenRaw.has(rawName)) {
            seenRaw.add(rawName);
            rawModelNames.push(rawName);
          }

          const methods = m.supportedGenerationMethods ?? [];
          if (methods.length > 0 && !methods.includes('generateContent')) continue;

          const cleanId = rawName.replace(/^models\//, '');
          if (!cleanId || seenClean.has(cleanId) || nonChatPattern.test(cleanId)) continue;
          seenClean.add(cleanId);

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

        pageToken = json.nextPageToken?.trim() || undefined;
        pagesFetched++;
      } while (pageToken && pagesFetched < MAX_PAGES);

      // Sort cleanly so newest Gemini chat models appear first in the dropdown
      discovered.sort((a, b) => geminiModelSortScore(b.modelId) - geminiModelSortScore(a.modelId) || a.modelId.localeCompare(b.modelId));

      return {
        status: 'valid',
        message: `Key verified. Synced ${discovered.length} chat models (${rawModelNames.length} total from models.list).`,
        discoveredModels: discovered,
        rawModelNames,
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

export function geminiModelSortScore(modelId: string): number {
  const id = modelId.toLowerCase();
  let score = 0;

  // Dynamically parse major.minor version (e.g. gemini-4.0 -> 4000, gemini-3.8 -> 3800,
  // gemini-3.0 / gemini-3 -> 3000, gemini-2.5 -> 2500, gemini-2.0 -> 2000)
  const geminiVer = /^gemini-(\d+)(?:\.(\d+))?/.exec(id);
  if (geminiVer) {
    const major = Number(geminiVer[1]) || 0;
    const minor = Number(geminiVer[2]) || 0;
    score += major * 1000 + minor * 100;
  } else if (/^gemini-(pro|flash)-latest/.test(id)) {
    score += 2600;
  } else if (/^gemini-/.test(id)) {
    score += 1500;
  } else if (/^gemma-(\d+)(?:\.(\d+))?/.test(id)) {
    const gemmaVer = /^gemma-(\d+)(?:\.(\d+))?/.exec(id);
    score += 500 + (Number(gemmaVer?.[1]) || 0) * 100 + (Number(gemmaVer?.[2]) || 0) * 10;
  } else if (/^gemma-/.test(id)) {
    score += 500;
  }

  if (id.includes('-pro')) score += 25;
  else if (id.includes('-flash-lite')) score += 10;
  else if (id.includes('-flash')) score += 20;

  // Prefer canonical/stable aliases over dated snapshots or experimental tags
  if (!/-\d{2,4}(-\d{2})?$/.test(id) && !id.includes('-exp')) score += 8;
  return score;
}
