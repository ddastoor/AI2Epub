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

const ANTHROPIC_VERSION = '2023-06-01';

export class ClaudeAdapter implements ProviderAdapter {
  readonly providerId = 'claude' as const;

  buildChatHttpRequest(request: ProviderChatRequest): BuiltProviderHttpRequest {
    const baseUrl = normalizeBaseUrl(request.baseUrl, PROVIDERS.claude.defaultBaseUrl);
    const url = `${baseUrl}/messages`;

    const thinkingApiFragment = buildThinkingApiFragment(
      'claude',
      request.thinkingCapability,
      request.thinkingSelection,
    );

    let maxTokens = Math.min(request.maxOutputTokens ?? 8192, request.model.maxOutputTokens || 16000);
    const thinkingObj = thinkingApiFragment?.thinking as
      | { type?: string; budget_tokens?: number }
      | undefined;

    // Anthropic requires max_tokens > budget_tokens whenever manual extended thinking budget is enabled
    if (thinkingObj?.type === 'enabled' && typeof thinkingObj.budget_tokens === 'number') {
      const minRequired = thinkingObj.budget_tokens + 2048;
      if (maxTokens <= thinkingObj.budget_tokens) {
        maxTokens = Math.min(
          Math.max(minRequired, thinkingObj.budget_tokens + 1024),
          request.model.maxOutputTokens || 64_000,
        );
      }
    }

    const body: Record<string, unknown> = {
      model: request.model.modelId,
      max_tokens: maxTokens,
      stream: true,
      messages: request.messages.map((m) => {
        const text = formatMessageTextWithFileAttachments(m.content, m.attachments);
        const imageBlocks: Array<Record<string, unknown>> = [];
        for (const att of m.attachments ?? []) {
          if (att.kind === 'image' && att.dataUrl) {
            const parsed = parseDataUrl(att.dataUrl);
            if (parsed) {
              imageBlocks.push({
                type: 'image',
                source: {
                  type: 'base64',
                  media_type: parsed.mimeType,
                  data: parsed.base64,
                },
              });
            }
          }
        }
        if (imageBlocks.length > 0) {
          const blocks = [...imageBlocks];
          if (text) blocks.push({ type: 'text', text });
          return { role: m.role, content: blocks };
        }
        return { role: m.role, content: text };
      }),
    };

    if (request.systemPrompt?.trim()) {
      body.system = request.systemPrompt.trim();
    }

    if (thinkingApiFragment) {
      if (thinkingApiFragment.thinking) {
        body.thinking = thinkingApiFragment.thinking;
      }
      if (thinkingApiFragment.output_config) {
        body.output_config = thinkingApiFragment.output_config;
      }
    }

    return {
      url,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': request.apiKey.trim(),
        'anthropic-version': ANTHROPIC_VERSION,
        'anthropic-dangerous-direct-browser-access': 'true',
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
        message: `Network error contacting Anthropic Claude: ${err instanceof Error ? err.message : String(err)}`,
        code: 'network',
      });
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw classifyHttpError(
        'Anthropic Claude',
        response.status,
        errText,
        response.headers.get('retry-after'),
      );
    }

    if (!response.body) {
      throw new ProviderError({
        message: 'Anthropic Claude returned an empty stream body.',
        code: 'provider_error',
      });
    }

    let fullText = '';
    let reasoningSummary = '';
    const usage: MessageUsageMetadata = {};

    for await (const sse of parseSseStream(response.body, request.signal)) {
      if (!sse.data || sse.data === '[DONE]') continue;
      try {
        const parsed = JSON.parse(sse.data) as {
          type?: string;
          message?: { usage?: { input_tokens?: number; output_tokens?: number } };
          delta?: {
            type?: string;
            text?: string;
            thinking?: string;
            stop_reason?: string;
          };
          usage?: { output_tokens?: number };
          error?: { message?: string };
        };

        if (parsed.type === 'error' && parsed.error?.message) {
          throw new ProviderError({
            message: `Anthropic Claude stream error: ${parsed.error.message}`,
            code: 'provider_error',
          });
        }

        if (parsed.type === 'message_start' && parsed.message?.usage) {
          usage.inputTokens = parsed.message.usage.input_tokens;
        }

        if (parsed.type === 'content_block_delta' && parsed.delta) {
          if (parsed.delta.type === 'thinking_delta' && parsed.delta.thinking) {
            reasoningSummary += parsed.delta.thinking;
            onChunk({ reasoningSummaryDelta: parsed.delta.thinking });
          } else if (parsed.delta.type === 'text_delta' && parsed.delta.text) {
            fullText += parsed.delta.text;
            onChunk({ textDelta: parsed.delta.text });
          }
        }

        if (parsed.type === 'message_delta') {
          if (parsed.usage?.output_tokens !== undefined) {
            usage.outputTokens = parsed.usage.output_tokens;
            usage.totalTokens = (usage.inputTokens ?? 0) + usage.outputTokens;
          }
          onChunk({
            usage: { ...usage },
            finishReason: parsed.delta?.stop_reason,
          });
        }
      } catch (err) {
        if (err instanceof ProviderError) throw err;
      }
    }

    return {
      fullText,
      reasoningSummary,
      usage: usage.inputTokens !== undefined || usage.outputTokens !== undefined ? usage : undefined,
      thinkingApiFragment: built.thinkingApiFragment,
    };
  }

  async validateAndDiscoverModels(
    apiKey: string,
    baseUrl?: string,
    signal?: AbortSignal,
  ): Promise<AccountValidationResult> {
    const resolvedBase = normalizeBaseUrl(baseUrl, PROVIDERS.claude.defaultBaseUrl);
    try {
      const rawModelNames: string[] = [];
      const seen = new Set<string>();
      const discovered: ModelDefinition[] = [];

      let afterId: string | undefined;
      let pagesFetched = 0;
      const MAX_PAGES = 10;

      do {
        const query = afterId
          ? `limit=100&after_id=${encodeURIComponent(afterId)}`
          : 'limit=100';
        const response = await fetch(`${resolvedBase}/models?${query}`, {
          method: 'GET',
          headers: {
            'x-api-key': apiKey.trim(),
            'anthropic-version': ANTHROPIC_VERSION,
            'anthropic-dangerous-direct-browser-access': 'true',
          },
          signal,
        });

        if (!response.ok) {
          const errText = await response.text().catch(() => '');
          const classified = classifyHttpError(
            'Anthropic Claude',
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
          data?: Array<{ id?: string; display_name?: string }>;
          has_more?: boolean;
          last_id?: string;
        };

        for (const item of json.data ?? []) {
          const id = (item.id || '').trim();
          if (!id || seen.has(id)) continue;
          seen.add(id);
          rawModelNames.push(id);
          discovered.push(
            resolveDiscoveredModel('claude', id, 'discovered', {
              displayName: item.display_name || id,
            }),
          );
        }

        afterId = json.has_more && json.last_id ? json.last_id : undefined;
        pagesFetched++;
      } while (afterId && pagesFetched < MAX_PAGES);

      return {
        status: 'valid',
        message: `Key verified. Synced ${discovered.length} Claude models.`,
        discoveredModels: discovered,
        rawModelNames,
      };
    } catch (err) {
      return {
        status: 'network_error',
        message: `Network error verifying Claude key: ${err instanceof Error ? err.message : String(err)}`,
        discoveredModels: [],
      };
    }
  }
}
