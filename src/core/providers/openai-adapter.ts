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
import { formatMessageTextWithFileAttachments } from '@/core/chat/attachment-processor';

export class OpenAiAdapter implements ProviderAdapter {
  readonly providerId = 'openai' as const;

  buildChatHttpRequest(request: ProviderChatRequest): BuiltProviderHttpRequest {
    const baseUrl = normalizeBaseUrl(request.baseUrl, PROVIDERS.openai.defaultBaseUrl);
    const url = `${baseUrl}/responses`;

    const thinkingApiFragment = buildThinkingApiFragment(
      'openai',
      request.thinkingCapability,
      request.thinkingSelection,
    );

    const body: Record<string, unknown> = {
      model: request.model.modelId,
      stream: true,
      input: request.messages.map((m) => {
        const text = formatMessageTextWithFileAttachments(m.content, m.attachments);
        const images = (m.attachments ?? []).filter((a) => a.kind === 'image' && a.dataUrl);
        if (images.length > 0) {
          const parts: Array<Record<string, unknown>> = [];
          if (text) parts.push({ type: 'input_text', text });
          for (const img of images) {
            parts.push({ type: 'input_image', image_url: img.dataUrl });
          }
          return { role: m.role, content: parts };
        }
        return { role: m.role, content: text };
      }),
    };

    if (request.systemPrompt?.trim()) {
      body.instructions = request.systemPrompt.trim();
    }

    if (request.maxOutputTokens) {
      body.max_output_tokens = request.maxOutputTokens;
    }

    if (thinkingApiFragment?.reasoning) {
      body.reasoning = thinkingApiFragment.reasoning;
    }

    return {
      url,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${request.apiKey.trim()}`,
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
        message: `Network error contacting OpenAI: ${err instanceof Error ? err.message : String(err)}`,
        code: 'network',
      });
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw classifyHttpError(
        'OpenAI',
        response.status,
        errText,
        response.headers.get('retry-after'),
      );
    }

    if (!response.body) {
      throw new ProviderError({
        message: 'OpenAI returned an empty stream body.',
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
          type?: string;
          delta?: string;
          response?: {
            status?: string;
            usage?: {
              input_tokens?: number;
              output_tokens?: number;
              total_tokens?: number;
              output_tokens_details?: { reasoning_tokens?: number };
            };
          };
          // Fallback compatibility if a custom OpenAI endpoint returns chat.completions chunks
          choices?: Array<{
            delta?: { content?: string; reasoning?: string };
            finish_reason?: string | null;
          }>;
          usage?: {
            prompt_tokens?: number;
            completion_tokens?: number;
            total_tokens?: number;
            completion_tokens_details?: { reasoning_tokens?: number };
          };
          error?: { message?: string };
        };

        if (parsed.type === 'error' || parsed.error?.message) {
          throw new ProviderError({
            message: `OpenAI stream error: ${parsed.error?.message ?? 'Unknown stream error'}`,
            code: 'provider_error',
          });
        }

        if (parsed.type === 'response.output_text.delta' && typeof parsed.delta === 'string') {
          fullText += parsed.delta;
          onChunk({ textDelta: parsed.delta });
        } else if (
          parsed.type === 'response.reasoning_summary_text.delta' &&
          typeof parsed.delta === 'string'
        ) {
          reasoningSummary += parsed.delta;
          onChunk({ reasoningSummaryDelta: parsed.delta });
        } else if (parsed.type === 'response.completed' && parsed.response?.usage) {
          const u = parsed.response.usage;
          usage = {
            inputTokens: u.input_tokens,
            outputTokens: u.output_tokens,
            reasoningTokens: u.output_tokens_details?.reasoning_tokens,
            totalTokens: u.total_tokens,
          };
          onChunk({ usage, finishReason: parsed.response.status });
        } else if (parsed.choices?.[0]?.delta) {
          const d = parsed.choices[0].delta;
          if (d.reasoning) {
            reasoningSummary += d.reasoning;
            onChunk({ reasoningSummaryDelta: d.reasoning });
          }
          if (d.content) {
            fullText += d.content;
            onChunk({ textDelta: d.content });
          }
          if (parsed.usage) {
            usage = {
              inputTokens: parsed.usage.prompt_tokens,
              outputTokens: parsed.usage.completion_tokens,
              reasoningTokens: parsed.usage.completion_tokens_details?.reasoning_tokens,
              totalTokens: parsed.usage.total_tokens,
            };
            onChunk({ usage, finishReason: parsed.choices[0].finish_reason ?? undefined });
          }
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
    const resolvedBase = normalizeBaseUrl(baseUrl, PROVIDERS.openai.defaultBaseUrl);
    try {
      const response = await fetch(`${resolvedBase}/models`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey.trim()}`,
        },
        signal,
      });

      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        const classified = classifyHttpError(
          'OpenAI',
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
        data?: Array<{ id?: string }>;
      };

      const rawModelNames: string[] = [];
      const seen = new Set<string>();
      const chatPattern = /^(gpt-|o[134](-|$)|chatgpt-|codex-)/i;
      const excludePattern = /(audio|realtime|transcribe|tts|whisper|dall-e|embedding|moderation|sora|image)/i;
      const discovered: ModelDefinition[] = [];
      for (const item of json.data ?? []) {
        const id = (item.id || '').trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        rawModelNames.push(id);
        if (!chatPattern.test(id) || excludePattern.test(id)) continue;
        discovered.push(resolveDiscoveredModel('openai', id, 'discovered'));
      }

      discovered.sort((a, b) => a.modelId.localeCompare(b.modelId));

      return {
        status: 'valid',
        message: `Key verified. Synced ${discovered.length} OpenAI chat/reasoning models (${rawModelNames.length} total).`,
        discoveredModels: discovered,
        rawModelNames,
      };
    } catch (err) {
      return {
        status: 'network_error',
        message: `Network error verifying OpenAI key: ${err instanceof Error ? err.message : String(err)}`,
        discoveredModels: [],
      };
    }
  }
}
