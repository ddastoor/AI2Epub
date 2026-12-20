import type { ProviderId } from '@/core/types';
import { ClaudeAdapter } from '@/core/providers/claude-adapter';
import { GeminiAdapter } from '@/core/providers/gemini-adapter';
import { OpenAiAdapter } from '@/core/providers/openai-adapter';
import { OpenRouterAdapter } from '@/core/providers/openrouter-adapter';
import type { ProviderAdapter } from '@/core/providers/provider-adapter';

const ADAPTER_REGISTRY: Record<ProviderId, ProviderAdapter> = {
  gemini: new GeminiAdapter(),
  claude: new ClaudeAdapter(),
  openai: new OpenAiAdapter(),
  openrouter: new OpenRouterAdapter(),
};

export function getProviderAdapter(providerId: ProviderId): ProviderAdapter {
  return ADAPTER_REGISTRY[providerId];
}

export * from '@/core/providers/provider-adapter';
