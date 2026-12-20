import type {
  AccountHealthStatus,
  AccountProfile,
  ChatAttachment,
  MessageUsageMetadata,
  ModelDefinition,
  ProviderId,
  ThinkingCapability,
  ThinkingSelection,
} from '@/core/types';

export type ProviderErrorCode =
  | 'invalid_key'
  | 'rate_limit'
  | 'out_of_credits'
  | 'model_unavailable'
  | 'unsupported_thinking'
  | 'context_limit'
  | 'network'
  | 'aborted'
  | 'provider_error';

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly httpStatus?: number;
  readonly retryAfterSeconds?: number;
  readonly suggestedReplacementModelId?: string;
  readonly guidance: string;

  constructor(options: {
    message: string;
    code: ProviderErrorCode;
    httpStatus?: number;
    retryAfterSeconds?: number;
    suggestedReplacementModelId?: string;
    guidance?: string;
  }) {
    super(options.message);
    this.name = 'ProviderError';
    this.code = options.code;
    this.httpStatus = options.httpStatus;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.suggestedReplacementModelId = options.suggestedReplacementModelId;
    this.guidance =
      options.guidance ??
      'Check your API key, selected model, or network connection and retry.';
  }
}

export interface ApiMessageInput {
  role: 'user' | 'assistant';
  content: string;
  attachments?: ChatAttachment[];
}

export interface ProviderChatRequest {
  apiKey: string;
  baseUrl?: string;
  model: ModelDefinition;
  messages: ApiMessageInput[];
  systemPrompt?: string;
  thinkingCapability: ThinkingCapability;
  thinkingSelection?: ThinkingSelection;
  maxOutputTokens?: number;
  signal?: AbortSignal;
}

export interface BuiltProviderHttpRequest {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  thinkingApiFragment: Record<string, unknown> | null;
}

export interface ProviderStreamChunk {
  textDelta?: string;
  reasoningSummaryDelta?: string;
  usage?: MessageUsageMetadata;
  finishReason?: string;
}

export interface AccountValidationResult {
  status: AccountHealthStatus;
  message: string;
  discoveredModels: ModelDefinition[];
  /** Raw model names/IDs as returned directly by the provider's list endpoint */
  rawModelNames?: string[];
  /** Live credit balance snapshot when exposed by the provider API (OpenRouter) */
  liveCreditsInfo?: AccountProfile['liveCreditsInfo'];
}

export interface ProviderAdapter {
  readonly providerId: ProviderId;
  buildChatHttpRequest(request: ProviderChatRequest): BuiltProviderHttpRequest;
  streamChat(
    request: ProviderChatRequest,
    onChunk: (chunk: ProviderStreamChunk) => void,
  ): Promise<{
    fullText: string;
    reasoningSummary: string;
    usage?: MessageUsageMetadata;
    thinkingApiFragment: Record<string, unknown> | null;
  }>;
  validateAndDiscoverModels(
    apiKey: string,
    baseUrl?: string,
    signal?: AbortSignal,
  ): Promise<AccountValidationResult>;
  fetchLiveCredits?(
    apiKey: string,
    baseUrl?: string,
    signal?: AbortSignal,
  ): Promise<AccountProfile['liveCreditsInfo'] | null>;
}

export function classifyHttpError(
  providerName: string,
  status: number,
  rawBody: string,
  retryAfterHeader?: string | null,
): ProviderError {
  let parsedMessage = rawBody.trim();
  try {
    const json = JSON.parse(rawBody) as {
      error?: { message?: string; type?: string; code?: string } | string;
      message?: string;
    };
    if (typeof json.error === 'string') {
      parsedMessage = json.error;
    } else if (json.error?.message) {
      parsedMessage = json.error.message;
    } else if (json.message) {
      parsedMessage = json.message;
    }
  } catch {
    // Keep raw text snippet
  }

  const snippet = parsedMessage.slice(0, 320) || `HTTP ${status}`;
  const lower = snippet.toLowerCase();

  if (status === 401 || status === 403 || lower.includes('api key') || lower.includes('invalid x-api-key') || lower.includes('incorrect api key')) {
    return new ProviderError({
      message: `${providerName} rejected the API credential (${status}): ${snippet}`,
      code: 'invalid_key',
      httpStatus: status,
      guidance: 'Verify this API key profile in API Key Configuration or switch to another active key.',
    });
  }

  if (
    status === 402 ||
    lower.includes('credit balance is too low') ||
    lower.includes('insufficient_quota') ||
    lower.includes('insufficient credits') ||
    lower.includes('exceeded your current quota') ||
    lower.includes('billing hard limit') ||
    lower.includes('out of credits')
  ) {
    return new ProviderError({
      message: `${providerName} credits/quota exhausted (${status}): ${snippet}`,
      code: 'out_of_credits',
      httpStatus: status,
      guidance:
        'Switch to a lighter/lower-cost model, switch to a backup API key, or add credits in your provider billing console.',
    });
  }

  if (status === 429 || lower.includes('rate limit') || lower.includes('quota')) {
    const retryAfter = retryAfterHeader ? Number(retryAfterHeader) : undefined;
    return new ProviderError({
      message: `${providerName} rate limit or quota reached (${status}): ${snippet}`,
      code: 'rate_limit',
      httpStatus: status,
      retryAfterSeconds: Number.isFinite(retryAfter) ? retryAfter : undefined,
      guidance:
        'Wait briefly before retrying, switch to a lighter model, or switch to another API key profile configured for this provider.',
    });
  }

  if (
    status === 404 ||
    lower.includes('no longer available') ||
    lower.includes('model_not_found') ||
    lower.includes('not found for api version') ||
    lower.includes('is not supported for generatecontent') ||
    lower.includes('does not exist or you do not have access') ||
    lower.includes('has been deprecated') ||
    lower.includes('has been retired')
  ) {
    const suggested = extractSuggestedReplacementModelId(snippet);
    return new ProviderError({
      message: `${providerName} API error (${status}): ${snippet}`,
      code: 'model_unavailable',
      httpStatus: status,
      suggestedReplacementModelId: suggested,
      guidance: suggested
        ? `This model is unavailable for this API key and has been hidden from its dropdown. Switch to "${suggested}" to retry.`
        : 'This model is unavailable for this API key and has been hidden from its dropdown. Choose another available model to retry.',
    });
  }

  if (
    status === 400 &&
    (lower.includes('thinking') ||
      lower.includes('reasoning') ||
      lower.includes('budget_tokens') ||
      lower.includes('effort'))
  ) {
    return new ProviderError({
      message: `${providerName} rejected the thinking/reasoning parameter (${status}): ${snippet}`,
      code: 'unsupported_thinking',
      httpStatus: status,
      guidance:
        'Choose a different thinking level/budget supported by this model, or update the model capability override in AI Models.',
    });
  }

  if (
    lower.includes('context length') ||
    lower.includes('maximum context') ||
    lower.includes('token limit') ||
    lower.includes('too many tokens')
  ) {
    return new ProviderError({
      message: `${providerName} reported a context window limit error (${status}): ${snippet}`,
      code: 'context_limit',
      httpStatus: status,
      guidance:
        'Use the Context Window Manager (Sliding Window or AI Summary Checkpoint) or switch to a larger-context model.',
    });
  }

  return new ProviderError({
    message: `${providerName} API error (${status}): ${snippet}`,
    code: 'provider_error',
    httpStatus: status,
    guidance: 'Inspect the error details above and retry or switch models.',
  });
}

export function normalizeBaseUrl(customBaseUrl: string | undefined, fallback: string): string {
  const chosen = (customBaseUrl || fallback).trim();
  return chosen.replace(/\/+$/, '');
}

/**
 * Extracts a recommended replacement model ID from provider deprecation/404 errors, e.g.:
 * "This model models/gemini-2.5-pro is no longer available to new users.
 *  Please update your code to use models/gemini-3.0-flash for the latest features..."
 */
export function extractSuggestedReplacementModelId(errorText: string): string | undefined {
  const patterns = [
    /(?:update your code to use|please use|switch to|migrate to|replaced by|instead use|try using|try)\s+[`'"]?(?:models\/)?([a-zA-Z0-9][a-zA-Z0-9._:/-]{1,80})[`'"]?/i,
    /\buse\s+[`'"]?models\/([a-zA-Z0-9][a-zA-Z0-9._:-]{1,80})[`'"]?/i,
  ];
  for (const re of patterns) {
    const match = re.exec(errorText);
    if (!match?.[1]) continue;
    const cleaned = match[1].replace(/[.,;:!?)'"`]+$/, '').replace(/^models\//i, '').trim();
    // Ensure candidate looks like an actual model identifier (contains digit/hyphen/slash or known family)
    if (
      cleaned.length >= 2 &&
      !cleaned.startsWith('http') &&
      (/[-/\d]/.test(cleaned) || /^(gemini|gemma|claude|gpt|o\d|llama|mistral|deepseek|qwen)/i.test(cleaned))
    ) {
      return cleaned;
    }
  }
  return undefined;
}
