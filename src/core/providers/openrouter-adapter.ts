import {
  buildThinkingApiFragment,
  PROVIDERS,
  resolveDiscoveredModel,
} from '@/core/models/capability-registry';
import type { AccountProfile, MessageUsageMetadata, ModelDefinition } from '@/core/types';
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
import { formatMessageTextWithFileAttachments } from '@/core/chat/attachment-processor';

export class OpenRouterAdapter implements ProviderAdapter {
  readonly providerId = 'openrouter' as const;

  buildChatHttpRequest(request: ProviderChatRequest): BuiltProviderHttpRequest {
    const baseUrl = normalizeBaseUrl(request.baseUrl, PROVIDERS.openrouter.defaultBaseUrl);
    const url = `${baseUrl}/chat/completions`;

    const thinkingApiFragment = buildThinkingApiFragment(
      'openrouter',
      request.thinkingCapability,
      request.thinkingSelection,
    );

    const apiMessages: Array<{ role: string; content: string | Array<Record<string, unknown>> }> = [];
    if (request.systemPrompt?.trim()) {
      apiMessages.push({ role: 'system', content: request.systemPrompt.trim() });
    }
    for (const m of request.messages) {
      const text = formatMessageTextWithFileAttachments(m.content, m.attachments);
      const images = (m.attachments ?? []).filter((a) => a.kind === 'image' && a.dataUrl);
      if (images.length > 0) {
        const parts: Array<Record<string, unknown>> = [];
        if (text) parts.push({ type: 'text', text });
        for (const img of images) {
          parts.push({ type: 'image_url', image_url: { url: img.dataUrl } });
        }
        apiMessages.push({ role: m.role, content: parts });
      } else {
        apiMessages.push({ role: m.role, content: text });
      }
    }

    const body: Record<string, unknown> = {
      model: request.model.modelId,
      stream: true,
      usage: { include: true },
      messages: apiMessages,
    };

    if (request.maxOutputTokens) {
      body.max_tokens = request.maxOutputTokens;
    }

    if (thinkingApiFragment?.reasoning) {
      body.reasoning = thinkingApiFragment.reasoning;
    }

    return {
      url,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${request.apiKey.trim()}`,
        'X-Title': 'AI-to-EPUB',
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
        message: `Network error contacting OpenRouter: ${err instanceof Error ? err.message : String(err)}`,
        code: 'network',
      });
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw classifyHttpError(
        'OpenRouter',
        response.status,
        errText,
        response.headers.get('retry-after'),
      );
    }

    if (!response.body) {
      throw new ProviderError({
        message: 'OpenRouter returned an empty stream body.',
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
          choices?: Array<{
            delta?: {
              content?: string;
              reasoning?: string;
              reasoning_content?: string;
            };
            finish_reason?: string | null;
          }>;
          usage?: {
            prompt_tokens?: number;
            completion_tokens?: number;
            total_tokens?: number;
            cost?: number;
            completion_tokens_details?: { reasoning_tokens?: number };
          };
          error?: { message?: string };
        };

        if (parsed.error?.message) {
          throw new ProviderError({
            message: `OpenRouter stream error: ${parsed.error.message}`,
            code: 'provider_error',
          });
        }

        const delta = parsed.choices?.[0]?.delta;
        if (delta) {
          const reasonPart = delta.reasoning || delta.reasoning_content;
          if (reasonPart) {
            reasoningSummary += reasonPart;
            onChunk({ reasoningSummaryDelta: reasonPart });
          }
          if (delta.content) {
            fullText += delta.content;
            onChunk({ textDelta: delta.content });
          }
        }

        if (parsed.usage) {
          usage = {
            inputTokens: parsed.usage.prompt_tokens,
            outputTokens: parsed.usage.completion_tokens,
            reasoningTokens: parsed.usage.completion_tokens_details?.reasoning_tokens,
            totalTokens: parsed.usage.total_tokens,
            exactCostUsd:
              typeof parsed.usage.cost === 'number' && Number.isFinite(parsed.usage.cost)
                ? parsed.usage.cost
                : undefined,
          };
          onChunk({ usage, finishReason: parsed.choices?.[0]?.finish_reason ?? undefined });
        }
      } catch (err) {
        if (err instanceof ProviderError) throw err;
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
    const resolvedBase = normalizeBaseUrl(baseUrl, PROVIDERS.openrouter.defaultBaseUrl);
    try {
      // First verify key against /auth/key (or /models if custom endpoint)
      const authRes = await fetch(`${resolvedBase}/auth/key`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey.trim()}`,
        },
        signal,
      });

      if (authRes.status === 401 || authRes.status === 403) {
        const errText = await authRes.text().catch(() => '');
        const classified = classifyHttpError('OpenRouter', authRes.status, errText);
        return {
          status: 'invalid',
          message: classified.message,
          discoveredModels: [],
        };
      }

      if (authRes.status === 429) {
        const errText = await authRes.text().catch(() => '');
        const classified = classifyHttpError('OpenRouter', authRes.status, errText);
        return {
          status: 'rate_limited',
          message: classified.message,
          discoveredModels: [],
        };
      }

      let liveCreditsInfo: AccountProfile['liveCreditsInfo'] | undefined;
      if (authRes.ok) {
        try {
          const authJson = (await authRes.json()) as {
            data?: {
              limit?: number | null;
              limit_remaining?: number | null;
              usage?: number;
              usage_daily?: number;
              is_free_tier?: boolean;
            };
          };
          const d = authJson.data;
          if (d && (typeof d.usage === 'number' || typeof d.limit_remaining === 'number' || d.limit !== undefined)) {
            liveCreditsInfo = {
              limitUsd: typeof d.limit === 'number' ? d.limit : null,
              remainingUsd: typeof d.limit_remaining === 'number' ? d.limit_remaining : null,
              usageUsd: typeof d.usage === 'number' ? d.usage : 0,
              usageDailyUsd: typeof d.usage_daily === 'number' ? d.usage_daily : undefined,
              isFreeTier: typeof d.is_free_tier === 'boolean' ? d.is_free_tier : undefined,
              fetchedAt: new Date().toISOString(),
            };
          }
        } catch {
          // Non-fatal if custom OpenRouter-compatible endpoint omits auth/key JSON
        }
      }

      const modelsRes = await fetch(`${resolvedBase}/models`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey.trim()}`,
        },
        signal,
      });

      if (!modelsRes.ok) {
        const errText = await modelsRes.text().catch(() => '');
        const classified = classifyHttpError('OpenRouter', modelsRes.status, errText);
        return {
          status: classified.code === 'rate_limit' ? 'rate_limited' : 'invalid',
          message: classified.message,
          discoveredModels: [],
        };
      }

      const json = (await modelsRes.json()) as {
        data?: Array<{
          id?: string;
          name?: string;
          description?: string;
          context_length?: number;
          top_provider?: { max_completion_tokens?: number };
          supported_parameters?: string[];
        }>;
      };

      const rawModelNames: string[] = [];
      const discovered: ModelDefinition[] = [];
      const allItems = json.data ?? [];
      for (const item of allItems) {
        if (!item.id) continue;
        rawModelNames.push(item.id);
        if (discovered.length < 250) {
          discovered.push(
            resolveDiscoveredModel('openrouter', item.id, 'discovered', {
              displayName: item.name || item.id,
              description: item.description,
              contextWindow: item.context_length,
              maxOutputTokens: item.top_provider?.max_completion_tokens,
              openRouterSupportedParameters: item.supported_parameters,
            }),
          );
        }
      }

      return {
        status: 'valid',
        message: `Key verified. Synced ${discovered.length} OpenRouter models (${rawModelNames.length} total).`,
        discoveredModels: discovered,
        rawModelNames,
        liveCreditsInfo,
      };
    } catch (err) {
      return {
        status: 'network_error',
        message: `Network error verifying OpenRouter key: ${err instanceof Error ? err.message : String(err)}`,
        discoveredModels: [],
      };
    }
  }

  async fetchLiveCredits(
    apiKey: string,
    baseUrl?: string,
    signal?: AbortSignal,
  ): Promise<AccountProfile['liveCreditsInfo'] | null> {
    const resolvedBase = normalizeBaseUrl(baseUrl, PROVIDERS.openrouter.defaultBaseUrl);
    try {
      const res = await fetch(`${resolvedBase}/auth/key`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey.trim()}`,
        },
        signal,
      });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        data?: {
          limit?: number | null;
          limit_remaining?: number | null;
          usage?: number;
          usage_daily?: number;
          is_free_tier?: boolean;
        };
      };
      const d = json.data;
      if (!d) return null;
      return {
        limitUsd: typeof d.limit === 'number' ? d.limit : null,
        remainingUsd: typeof d.limit_remaining === 'number' ? d.limit_remaining : null,
        usageUsd: typeof d.usage === 'number' ? d.usage : 0,
        usageDailyUsd: typeof d.usage_daily === 'number' ? d.usage_daily : undefined,
        isFreeTier: typeof d.is_free_tier === 'boolean' ? d.is_free_tier : undefined,
        fetchedAt: new Date().toISOString(),
      };
    } catch {
      return null;
    }
  }
}
