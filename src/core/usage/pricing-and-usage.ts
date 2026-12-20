import type {
  AccountProfile,
  MessageUsageMetadata,
  ModelDefinition,
  ProviderId,
} from '@/core/types';

export interface ModelPricingRate {
  inputPer1M: number;
  outputPer1M: number;
  /** Whether output_tokens from this provider already includes reasoning_tokens */
  outputIncludesReasoning: boolean;
}

export const PROVIDER_BILLING_URLS: Record<ProviderId, string> = {
  gemini: 'https://aistudio.google.com/usage',
  claude: 'https://console.anthropic.com/settings/billing',
  openai: 'https://platform.openai.com/settings/organization/billing/overview',
  openrouter: 'https://openrouter.ai/settings/credits',
};

/**
 * Published reference pricing rates (USD per 1M tokens) for transparent local cost estimates.
 * OpenRouter overrides these whenever the API returns an exact `usage.cost`.
 * Unknown / preview models with unpublished pricing return null rather than guessing.
 */
export function lookupModelPricingRate(
  providerId: ProviderId,
  modelId: string,
): ModelPricingRate | null {
  const id = modelId.toLowerCase();

  if (providerId === 'gemini') {
    if (id.includes('2.5-flash-lite') || id.includes('2.0-flash-lite')) {
      return { inputPer1M: 0.1, outputPer1M: 0.4, outputIncludesReasoning: false };
    }
    if (id.includes('2.5-flash')) {
      return { inputPer1M: 0.3, outputPer1M: 2.5, outputIncludesReasoning: false };
    }
    if (id.includes('2.5-pro')) {
      return { inputPer1M: 1.25, outputPer1M: 10.0, outputIncludesReasoning: false };
    }
    if (id.includes('2.0-flash')) {
      return { inputPer1M: 0.1, outputPer1M: 0.4, outputIncludesReasoning: false };
    }
    if (id.includes('3-flash') || id.includes('3.0-flash')) {
      return { inputPer1M: 0.5, outputPer1M: 3.0, outputIncludesReasoning: false };
    }
    if (id.includes('3-pro') || id.includes('3.0-pro')) {
      return { inputPer1M: 2.0, outputPer1M: 12.0, outputIncludesReasoning: false };
    }
    return null;
  }

  if (providerId === 'claude') {
    if (id.includes('opus-4')) {
      return { inputPer1M: 15.0, outputPer1M: 75.0, outputIncludesReasoning: true };
    }
    if (id.includes('sonnet-4') || id.includes('3-7-sonnet') || id.includes('3-5-sonnet')) {
      return { inputPer1M: 3.0, outputPer1M: 15.0, outputIncludesReasoning: true };
    }
    if (id.includes('haiku-4-5') || id.includes('haiku-4')) {
      return { inputPer1M: 1.0, outputPer1M: 5.0, outputIncludesReasoning: true };
    }
    if (id.includes('3-5-haiku') || id.includes('haiku')) {
      return { inputPer1M: 0.8, outputPer1M: 4.0, outputIncludesReasoning: true };
    }
    return null;
  }

  if (providerId === 'openai') {
    if (id.includes('gpt-5-nano')) {
      return { inputPer1M: 0.05, outputPer1M: 0.4, outputIncludesReasoning: true };
    }
    if (id.includes('gpt-5-mini')) {
      return { inputPer1M: 0.25, outputPer1M: 2.0, outputIncludesReasoning: true };
    }
    if (id.startsWith('gpt-5')) {
      return { inputPer1M: 1.25, outputPer1M: 10.0, outputIncludesReasoning: true };
    }
    if (id === 'o4-mini' || id.startsWith('o4-mini-')) {
      return { inputPer1M: 1.1, outputPer1M: 4.4, outputIncludesReasoning: true };
    }
    if (id === 'o3' || id.startsWith('o3-')) {
      return { inputPer1M: 2.0, outputPer1M: 8.0, outputIncludesReasoning: true };
    }
    if (id.includes('gpt-4.1-nano')) {
      return { inputPer1M: 0.1, outputPer1M: 0.4, outputIncludesReasoning: true };
    }
    if (id.includes('gpt-4.1-mini')) {
      return { inputPer1M: 0.4, outputPer1M: 1.6, outputIncludesReasoning: true };
    }
    if (id.startsWith('gpt-4.1')) {
      return { inputPer1M: 2.0, outputPer1M: 8.0, outputIncludesReasoning: true };
    }
    if (id.includes('gpt-4o-mini')) {
      return { inputPer1M: 0.15, outputPer1M: 0.6, outputIncludesReasoning: true };
    }
    if (id.startsWith('gpt-4o')) {
      return { inputPer1M: 2.5, outputPer1M: 10.0, outputIncludesReasoning: true };
    }
    return null;
  }

  if (providerId === 'openrouter') {
    if (id.endsWith(':free')) {
      return { inputPer1M: 0, outputPer1M: 0, outputIncludesReasoning: true };
    }
    // Strip vendor prefix and delegate to published estimates when OpenRouter did not supply exact cost
    const slashIdx = id.indexOf('/');
    if (slashIdx > 0) {
      const vendor = id.slice(0, slashIdx);
      const inner = id.slice(slashIdx + 1);
      if (vendor === 'google') return lookupModelPricingRate('gemini', inner);
      if (vendor === 'anthropic') return lookupModelPricingRate('claude', inner);
      if (vendor === 'openai') return lookupModelPricingRate('openai', inner);
    }
    return null;
  }

  return null;
}

export interface ComputedTurnCost {
  costUsd?: number;
  isExact: boolean;
}

export function computeTurnCost(
  providerId: ProviderId,
  modelId: string,
  usage: MessageUsageMetadata | undefined,
): ComputedTurnCost {
  if (!usage) return { costUsd: undefined, isExact: false };
  if (typeof usage.exactCostUsd === 'number' && Number.isFinite(usage.exactCostUsd)) {
    return { costUsd: Math.max(0, usage.exactCostUsd), isExact: true };
  }

  const rate = lookupModelPricingRate(providerId, modelId);
  if (!rate) return { costUsd: undefined, isExact: false };

  const inTok = Math.max(0, usage.inputTokens ?? 0);
  const outTok = Math.max(0, usage.outputTokens ?? 0);
  const reasonTok = Math.max(0, usage.reasoningTokens ?? 0);
  const billableOut = rate.outputIncludesReasoning ? outTok : outTok + reasonTok;

  const cost = (inTok * rate.inputPer1M + billableOut * rate.outputPer1M) / 1_000_000;
  return { costUsd: cost, isExact: false };
}

export function formatUsd(amount: number | undefined | null): string {
  if (amount === undefined || amount === null || !Number.isFinite(amount)) return '—';
  if (amount === 0) return '$0.00';
  if (amount < 0.0001) return '<$0.0001';
  if (amount < 0.01) return `$${amount.toFixed(4)}`;
  if (amount < 1) return `$${amount.toFixed(3)}`;
  return `$${amount.toFixed(2)}`;
}

/**
 * Picks the best lighter / lower-cost / higher-quota model available on the user's key
 * when the current model hits HTTP 429 rate-limit or out-of-credits errors.
 */
export function pickLighterModelForQuotaRecovery(
  providerId: ProviderId,
  failedModelId: string,
  availableModels: ModelDefinition[],
): ModelDefinition | undefined {
  const candidates = availableModels.filter((m) => m.modelId !== failedModelId);
  if (candidates.length === 0) return undefined;

  const scoreLightness = (modelId: string): number => {
    const id = modelId.toLowerCase();
    let score = 0;
    if (id.endsWith(':free')) score += 500;
    if (providerId === 'gemini') {
      if (id.includes('flash-lite')) score += 400;
      else if (id.includes('2.5-flash')) score += 340;
      else if (id.includes('2.0-flash')) score += 320;
      else if (id.includes('flash')) score += 300;
      else if (id.includes('gemma')) score += 260;
      else if (id.includes('pro') || id.includes('carbon') || id.includes('ultra')) score += 50;
      else score += 150;
    } else if (providerId === 'claude') {
      if (id.includes('haiku')) score += 400;
      else if (id.includes('sonnet')) score += 250;
      else if (id.includes('opus')) score += 50;
      else score += 150;
    } else if (providerId === 'openai') {
      if (id.includes('nano')) score += 420;
      else if (id.includes('mini')) score += 360;
      else if (id.includes('4o') && !id.includes('mini')) score += 200;
      else if (id.includes('4.1') && !id.includes('mini')) score += 180;
      else score += 100;
    } else {
      if (id.includes('flash-lite') || id.includes('nano') || id.includes('mini') || id.includes('haiku')) {
        score += 350;
      } else if (id.includes('flash') || id.includes('llama')) {
        score += 280;
      } else {
        score += 100;
      }
    }
    // Prefer canonical non-dated model IDs on ties
    if (!/-\d{2,4}(-\d{2})?$/.test(id)) score += 10;
    return score;
  };

  const sorted = [...candidates].sort(
    (a, b) => scoreLightness(b.modelId) - scoreLightness(a.modelId),
  );
  return sorted[0];
}

export function accumulateAccountLocalUsage(
  existing: AccountProfile['localUsageStats'],
  usage: MessageUsageMetadata | undefined,
  cost: ComputedTurnCost,
  timestampIso: string,
): NonNullable<AccountProfile['localUsageStats']> {
  const prev = existing ?? {
    totalRequests: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalReasoningTokens: 0,
    totalEstimatedCostUsd: 0,
  };
  const inTok = Math.max(0, usage?.inputTokens ?? 0);
  const outTok = Math.max(0, usage?.outputTokens ?? 0);
  const reasonTok = Math.max(0, usage?.reasoningTokens ?? 0);
  const addCost = typeof cost.costUsd === 'number' && Number.isFinite(cost.costUsd) ? cost.costUsd : 0;

  return {
    totalRequests: prev.totalRequests + 1,
    totalInputTokens: prev.totalInputTokens + inTok,
    totalOutputTokens: prev.totalOutputTokens + outTok,
    totalReasoningTokens: prev.totalReasoningTokens + reasonTok,
    totalEstimatedCostUsd: prev.totalEstimatedCostUsd + addCost,
    lastQueryInputTokens: inTok,
    lastQueryOutputTokens: outTok,
    lastQueryReasoningTokens: reasonTok,
    lastQueryCostUsd: cost.costUsd,
    lastQueryIsExactCost: cost.isExact,
    lastQueryAt: timestampIso,
  };
}
