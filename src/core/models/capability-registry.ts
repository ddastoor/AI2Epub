import type {
  ModelDefinition,
  ProviderId,
  ProviderMetadata,
  ThinkingCapability,
  ThinkingSelection,
} from '@/core/types';

export const PROVIDERS: Record<ProviderId, ProviderMetadata> = {
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    shortName: 'Gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    apiKeyPlaceholder: 'AIzaSy...',
    docsUrl: 'https://ai.google.dev/gemini-api/docs/thinking',
    supportsLiveModelDiscovery: true,
    browserCorsNote:
      'Direct browser requests supported via Google Generative Language API using x-goog-api-key.',
  },
  claude: {
    id: 'claude',
    name: 'Anthropic Claude',
    shortName: 'Claude',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    apiKeyPlaceholder: 'sk-ant-api03-...',
    docsUrl: 'https://docs.anthropic.com/en/docs/build-with-claude/extended-thinking',
    supportsLiveModelDiscovery: true,
    browserCorsNote:
      'Direct browser requests supported via Anthropic opt-in header (anthropic-dangerous-direct-browser-access: true).',
  },
  openai: {
    id: 'openai',
    name: 'OpenAI',
    shortName: 'OpenAI',
    defaultBaseUrl: 'https://api.openai.com/v1',
    apiKeyPlaceholder: 'sk-proj-...',
    docsUrl: 'https://platform.openai.com/docs/guides/reasoning',
    supportsLiveModelDiscovery: true,
    browserCorsNote:
      'Direct browser requests supported via clean fetch Bearer auth against OpenAI Responses/Models endpoints.',
  },
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter',
    shortName: 'OpenRouter',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    apiKeyPlaceholder: 'sk-or-v1-...',
    docsUrl: 'https://openrouter.ai/docs/use-cases/reasoning-tokens',
    supportsLiveModelDiscovery: true,
    browserCorsNote:
      'Direct browser requests natively supported by OpenRouter with dynamic supported_parameters discovery.',
  },
};

export const PROVIDER_LIST: ProviderMetadata[] = [
  PROVIDERS.gemini,
  PROVIDERS.claude,
  PROVIDERS.openai,
  PROVIDERS.openrouter,
];

export const UNSUPPORTED_THINKING: ThinkingCapability = {
  kind: 'unsupported',
  reason: 'Thinking effort not configurable for this model.',
};

export function makeCompositeModelId(providerId: ProviderId, modelId: string): string {
  return `${providerId}::${modelId}`;
}

const NOW_STATIC = '2026-12-01T00:00:00.000Z';

export const BUILTIN_MODELS: ModelDefinition[] = [
  // ===================== GOOGLE GEMINI =====================
  {
    compositeId: makeCompositeModelId('gemini', 'gemini-3-pro-preview'),
    providerId: 'gemini',
    modelId: 'gemini-3-pro-preview',
    displayName: 'Gemini 3 Pro',
    contextWindow: 1_048_576,
    maxOutputTokens: 65_536,
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: true,
    source: 'builtin',
    description: 'Flagship Gemini 3 reasoning model supporting discrete thinkingLevel controls.',
    thinkingCapability: {
      kind: 'discrete_levels',
      label: 'Thinking Level',
      parameterType: 'gemini_thinking_level',
      options: [
        { value: 'low', label: 'Low', description: 'Fast reasoning with lower latency' },
        { value: 'medium', label: 'Medium', description: 'Balanced reasoning depth' },
        { value: 'high', label: 'High', description: 'Maximum analytical depth' },
      ],
      defaultValue: 'medium',
      allowOff: false,
    },
    updatedAt: NOW_STATIC,
  },
  {
    compositeId: makeCompositeModelId('gemini', 'gemini-3-flash-preview'),
    providerId: 'gemini',
    modelId: 'gemini-3-flash-preview',
    displayName: 'Gemini 3 Flash',
    contextWindow: 1_048_576,
    maxOutputTokens: 65_536,
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: true,
    source: 'builtin',
    description: 'High-speed Gemini 3 model supporting Minimal through High thinking levels.',
    thinkingCapability: {
      kind: 'discrete_levels',
      label: 'Thinking Level',
      parameterType: 'gemini_thinking_level',
      options: [
        { value: 'minimal', label: 'Minimal', description: 'Near-zero thinking overhead' },
        { value: 'low', label: 'Low', description: 'Light reasoning for quick answers' },
        { value: 'medium', label: 'Medium', description: 'Balanced thinking' },
        { value: 'high', label: 'High', description: 'Deep reasoning' },
      ],
      defaultValue: 'medium',
      allowOff: false,
    },
    updatedAt: NOW_STATIC,
  },
  {
    compositeId: makeCompositeModelId('gemini', 'gemini-2.5-pro'),
    providerId: 'gemini',
    modelId: 'gemini-2.5-pro',
    displayName: 'Gemini 2.5 Pro',
    contextWindow: 1_048_576,
    maxOutputTokens: 65_536,
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: true,
    source: 'builtin',
    description: 'Always-on thinking model with dynamic or explicit token budget (128–32,768).',
    thinkingCapability: {
      kind: 'token_budget',
      label: 'Thinking Budget',
      parameterType: 'gemini_thinking_budget',
      allowOff: false,
      allowAuto: true,
      minTokens: 128,
      maxTokens: 32_768,
      presets: [
        { value: 1024, label: 'Low (1,024 tokens)' },
        { value: 8192, label: 'Medium (8,192 tokens)' },
        { value: 24576, label: 'High (24,576 tokens)' },
        { value: 32768, label: 'Maximum (32,768 tokens)' },
      ],
      defaultMode: 'auto',
      defaultBudgetTokens: 8192,
    },
    updatedAt: NOW_STATIC,
  },
  {
    compositeId: makeCompositeModelId('gemini', 'gemini-2.5-flash'),
    providerId: 'gemini',
    modelId: 'gemini-2.5-flash',
    displayName: 'Gemini 2.5 Flash',
    contextWindow: 1_048_576,
    maxOutputTokens: 65_536,
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: true,
    source: 'builtin',
    description: 'Fast hybrid thinking model supporting Off (0), Dynamic (-1), or custom token budget.',
    thinkingCapability: {
      kind: 'token_budget',
      label: 'Thinking Budget',
      parameterType: 'gemini_thinking_budget',
      allowOff: true,
      allowAuto: true,
      minTokens: 0,
      maxTokens: 24_576,
      presets: [
        { value: 1024, label: 'Low (1,024 tokens)' },
        { value: 8192, label: 'Medium (8,192 tokens)' },
        { value: 24576, label: 'High (24,576 tokens)' },
      ],
      defaultMode: 'auto',
      defaultBudgetTokens: 8192,
    },
    updatedAt: NOW_STATIC,
  },
  {
    compositeId: makeCompositeModelId('gemini', 'gemini-2.0-flash'),
    providerId: 'gemini',
    modelId: 'gemini-2.0-flash',
    displayName: 'Gemini 2.0 Flash',
    contextWindow: 1_048_576,
    maxOutputTokens: 8_192,
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: true,
    source: 'builtin',
    description: 'Standard low-latency model without user-configurable thinking controls.',
    thinkingCapability: UNSUPPORTED_THINKING,
    updatedAt: NOW_STATIC,
  },

  // ===================== ANTHROPIC CLAUDE =====================
  {
    compositeId: makeCompositeModelId('claude', 'claude-opus-4-6'),
    providerId: 'claude',
    modelId: 'claude-opus-4-6',
    displayName: 'Claude Opus 4.6',
    contextWindow: 200_000,
    maxOutputTokens: 32_000,
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: true,
    source: 'builtin',
    description: 'Anthropic flagship with Adaptive Thinking and effort levels up to Max.',
    thinkingCapability: {
      kind: 'adaptive_effort',
      label: 'Adaptive Thinking Effort',
      parameterType: 'claude_adaptive_effort',
      allowOff: true,
      effortOptions: [
        { value: 'low', label: 'Low', description: 'Minimal deliberation' },
        { value: 'medium', label: 'Medium', description: 'Balanced reasoning' },
        { value: 'high', label: 'High', description: 'Deep careful analysis' },
        { value: 'max', label: 'Max', description: 'Opus-only maximum reasoning effort' },
      ],
      defaultEnabled: true,
      defaultEffort: 'high',
    },
    updatedAt: NOW_STATIC,
  },
  {
    compositeId: makeCompositeModelId('claude', 'claude-sonnet-4-6'),
    providerId: 'claude',
    modelId: 'claude-sonnet-4-6',
    displayName: 'Claude Sonnet 4.6',
    contextWindow: 200_000,
    maxOutputTokens: 16_000,
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: true,
    source: 'builtin',
    description: 'Balanced Anthropic model with Adaptive Thinking (Low, Medium, High).',
    thinkingCapability: {
      kind: 'adaptive_effort',
      label: 'Adaptive Thinking Effort',
      parameterType: 'claude_adaptive_effort',
      allowOff: true,
      effortOptions: [
        { value: 'low', label: 'Low' },
        { value: 'medium', label: 'Medium' },
        { value: 'high', label: 'High' },
      ],
      defaultEnabled: true,
      defaultEffort: 'medium',
    },
    updatedAt: NOW_STATIC,
  },
  {
    compositeId: makeCompositeModelId('claude', 'claude-sonnet-4-5-20250929'),
    providerId: 'claude',
    modelId: 'claude-sonnet-4-5-20250929',
    displayName: 'Claude Sonnet 4.5',
    contextWindow: 200_000,
    maxOutputTokens: 64_000,
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: true,
    source: 'builtin',
    description: 'Supports Extended Thinking with explicit token budget (minimum 1,024 tokens).',
    thinkingCapability: {
      kind: 'token_budget',
      label: 'Extended Thinking Budget',
      parameterType: 'claude_budget_tokens',
      allowOff: true,
      allowAuto: false,
      minTokens: 1024,
      maxTokens: 32_000,
      presets: [
        { value: 2048, label: 'Low (2,048 tokens)' },
        { value: 8192, label: 'Medium (8,192 tokens)' },
        { value: 16000, label: 'High (16,000 tokens)' },
        { value: 32000, label: 'Extended (32,000 tokens)' },
      ],
      defaultMode: 'off',
      defaultBudgetTokens: 8192,
    },
    updatedAt: NOW_STATIC,
  },
  {
    compositeId: makeCompositeModelId('claude', 'claude-3-5-haiku-20241022'),
    providerId: 'claude',
    modelId: 'claude-3-5-haiku-20241022',
    displayName: 'Claude 3.5 Haiku',
    contextWindow: 200_000,
    maxOutputTokens: 8_192,
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: false,
    source: 'builtin',
    description: 'Fast compact model without extended thinking support.',
    thinkingCapability: UNSUPPORTED_THINKING,
    updatedAt: NOW_STATIC,
  },

  // ===================== OPENAI =====================
  {
    compositeId: makeCompositeModelId('openai', 'gpt-5'),
    providerId: 'openai',
    modelId: 'gpt-5',
    displayName: 'GPT-5',
    contextWindow: 400_000,
    maxOutputTokens: 128_000,
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: true,
    source: 'builtin',
    description: 'Flagship OpenAI reasoning model supporting Minimal, Low, Medium, and High effort.',
    thinkingCapability: {
      kind: 'discrete_levels',
      label: 'Reasoning Effort',
      parameterType: 'openai_reasoning_effort',
      options: [
        { value: 'minimal', label: 'Minimal', description: 'Fastest with minimal reasoning' },
        { value: 'low', label: 'Low' },
        { value: 'medium', label: 'Medium' },
        { value: 'high', label: 'High', description: 'Thorough multi-step reasoning' },
      ],
      defaultValue: 'medium',
      allowOff: false,
    },
    updatedAt: NOW_STATIC,
  },
  {
    compositeId: makeCompositeModelId('openai', 'o3'),
    providerId: 'openai',
    modelId: 'o3',
    displayName: 'OpenAI o3',
    contextWindow: 200_000,
    maxOutputTokens: 100_000,
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: true,
    source: 'builtin',
    description: 'Dedicated OpenAI reasoning model supporting Low, Medium, and High effort.',
    thinkingCapability: {
      kind: 'discrete_levels',
      label: 'Reasoning Effort',
      parameterType: 'openai_reasoning_effort',
      options: [
        { value: 'low', label: 'Low' },
        { value: 'medium', label: 'Medium' },
        { value: 'high', label: 'High' },
      ],
      defaultValue: 'medium',
      allowOff: false,
    },
    updatedAt: NOW_STATIC,
  },
  {
    compositeId: makeCompositeModelId('openai', 'o4-mini'),
    providerId: 'openai',
    modelId: 'o4-mini',
    displayName: 'OpenAI o4-mini',
    contextWindow: 200_000,
    maxOutputTokens: 100_000,
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: true,
    source: 'builtin',
    description: 'Fast cost-efficient reasoning model with Low, Medium, and High effort.',
    thinkingCapability: {
      kind: 'discrete_levels',
      label: 'Reasoning Effort',
      parameterType: 'openai_reasoning_effort',
      options: [
        { value: 'low', label: 'Low' },
        { value: 'medium', label: 'Medium' },
        { value: 'high', label: 'High' },
      ],
      defaultValue: 'medium',
      allowOff: false,
    },
    updatedAt: NOW_STATIC,
  },
  {
    compositeId: makeCompositeModelId('openai', 'gpt-4.1'),
    providerId: 'openai',
    modelId: 'gpt-4.1',
    displayName: 'GPT-4.1',
    contextWindow: 1_047_576,
    maxOutputTokens: 32_768,
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: true,
    source: 'builtin',
    description: 'Long-context general model without configurable reasoning effort.',
    thinkingCapability: UNSUPPORTED_THINKING,
    updatedAt: NOW_STATIC,
  },
  {
    compositeId: makeCompositeModelId('openai', 'gpt-4o'),
    providerId: 'openai',
    modelId: 'gpt-4o',
    displayName: 'GPT-4o',
    contextWindow: 128_000,
    maxOutputTokens: 16_384,
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: true,
    source: 'builtin',
    description: 'Multimodal general model without configurable reasoning effort.',
    thinkingCapability: UNSUPPORTED_THINKING,
    updatedAt: NOW_STATIC,
  },

  // ===================== OPENROUTER =====================
  {
    compositeId: makeCompositeModelId('openrouter', 'anthropic/claude-sonnet-4.6'),
    providerId: 'openrouter',
    modelId: 'anthropic/claude-sonnet-4.6',
    displayName: 'Claude Sonnet 4.6 (via OpenRouter)',
    contextWindow: 200_000,
    maxOutputTokens: 16_000,
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: true,
    source: 'builtin',
    description: 'Unified OpenRouter reasoning effort routing to Anthropic Claude Sonnet 4.6.',
    thinkingCapability: {
      kind: 'discrete_levels',
      label: 'Reasoning Effort',
      parameterType: 'openrouter_reasoning_effort',
      options: [
        { value: 'low', label: 'Low' },
        { value: 'medium', label: 'Medium' },
        { value: 'high', label: 'High' },
      ],
      defaultValue: 'medium',
      allowOff: true,
    },
    updatedAt: NOW_STATIC,
  },
  {
    compositeId: makeCompositeModelId('openrouter', 'openai/o3'),
    providerId: 'openrouter',
    modelId: 'openai/o3',
    displayName: 'OpenAI o3 (via OpenRouter)',
    contextWindow: 200_000,
    maxOutputTokens: 100_000,
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: true,
    source: 'builtin',
    description: 'Unified OpenRouter reasoning effort routing to OpenAI o3.',
    thinkingCapability: {
      kind: 'discrete_levels',
      label: 'Reasoning Effort',
      parameterType: 'openrouter_reasoning_effort',
      options: [
        { value: 'low', label: 'Low' },
        { value: 'medium', label: 'Medium' },
        { value: 'high', label: 'High' },
      ],
      defaultValue: 'medium',
      allowOff: false,
    },
    updatedAt: NOW_STATIC,
  },
  {
    compositeId: makeCompositeModelId('openrouter', 'google/gemini-2.5-pro'),
    providerId: 'openrouter',
    modelId: 'google/gemini-2.5-pro',
    displayName: 'Gemini 2.5 Pro (via OpenRouter)',
    contextWindow: 1_048_576,
    maxOutputTokens: 65_536,
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: true,
    source: 'builtin',
    description: 'Unified OpenRouter reasoning token budget routing to Gemini 2.5 Pro.',
    thinkingCapability: {
      kind: 'token_budget',
      label: 'Reasoning Token Budget',
      parameterType: 'openrouter_max_tokens',
      allowOff: false,
      allowAuto: true,
      minTokens: 1024,
      maxTokens: 32_768,
      presets: [
        { value: 1024, label: 'Low (1,024 tokens)' },
        { value: 8192, label: 'Medium (8,192 tokens)' },
        { value: 24576, label: 'High (24,576 tokens)' },
      ],
      defaultMode: 'auto',
      defaultBudgetTokens: 8192,
    },
    updatedAt: NOW_STATIC,
  },
  {
    compositeId: makeCompositeModelId('openrouter', 'meta-llama/llama-3.3-70b-instruct'),
    providerId: 'openrouter',
    modelId: 'meta-llama/llama-3.3-70b-instruct',
    displayName: 'Llama 3.3 70B Instruct (via OpenRouter)',
    contextWindow: 131_072,
    maxOutputTokens: 16_384,
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: false,
    source: 'builtin',
    description: 'Open-weight general instruction model without configurable reasoning effort.',
    thinkingCapability: UNSUPPORTED_THINKING,
    updatedAt: NOW_STATIC,
  },
];

export const BUILTIN_MODEL_MAP: Map<string, ModelDefinition> = new Map(
  BUILTIN_MODELS.map((m) => [m.compositeId, m]),
);

export function getEffectiveThinkingCapability(model: ModelDefinition | null | undefined): ThinkingCapability {
  if (!model) return UNSUPPORTED_THINKING;
  return model.userCapabilityOverride ?? model.thinkingCapability;
}

export function getDefaultThinkingSelection(capability: ThinkingCapability): ThinkingSelection {
  switch (capability.kind) {
    case 'unsupported':
      return { kind: 'unsupported' };
    case 'discrete_levels': {
      const opt =
        capability.options.find((o) => o.value === capability.defaultValue) ?? capability.options[0];
      if (!opt) return { kind: 'unsupported' };
      return {
        kind: 'discrete_levels',
        level: opt.value,
        label: opt.label,
      };
    }
    case 'token_budget': {
      if (capability.defaultMode === 'off' && capability.allowOff) {
        return { kind: 'token_budget', mode: 'off', label: 'Off' };
      }
      if (capability.defaultMode === 'auto' && capability.allowAuto) {
        return { kind: 'token_budget', mode: 'auto', label: 'Dynamic (Auto)' };
      }
      const tokens = clampTokens(capability.defaultBudgetTokens, capability.minTokens, capability.maxTokens);
      return {
        kind: 'token_budget',
        mode: 'budget',
        budgetTokens: tokens,
        label: `${tokens.toLocaleString()} tokens`,
      };
    }
    case 'adaptive_effort': {
      if (!capability.defaultEnabled && capability.allowOff) {
        return { kind: 'adaptive_effort', enabled: false, label: 'Disabled' };
      }
      const opt =
        capability.effortOptions.find((o) => o.value === capability.defaultEffort) ??
        capability.effortOptions[0];
      return {
        kind: 'adaptive_effort',
        enabled: true,
        effort: opt?.value ?? 'medium',
        label: `Adaptive · ${opt?.label ?? 'Medium'}`,
      };
    }
  }
}

function clampTokens(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

export interface ValidatedThinkingResult {
  selection: ThinkingSelection;
  wasAdjusted: boolean;
  adjustmentReason?: string;
}

export function validateThinkingSelection(
  capability: ThinkingCapability,
  candidate: ThinkingSelection | null | undefined,
): ValidatedThinkingResult {
  if (capability.kind === 'unsupported') {
    const adjusted = Boolean(candidate && candidate.kind !== 'unsupported');
    return {
      selection: { kind: 'unsupported' },
      wasAdjusted: adjusted,
      adjustmentReason: adjusted ? capability.reason : undefined,
    };
  }

  if (!candidate || candidate.kind !== capability.kind) {
    return {
      selection: getDefaultThinkingSelection(capability),
      wasAdjusted: Boolean(candidate),
      adjustmentReason: candidate
        ? `Previous thinking mode is unsupported by this model; reset to ${formatThinkingSelectionShort(getDefaultThinkingSelection(capability))}.`
        : undefined,
    };
  }

  switch (capability.kind) {
    case 'discrete_levels': {
      const sel = candidate as Extract<ThinkingSelection, { kind: 'discrete_levels' }>;
      if (sel.level === 'off' && capability.allowOff) {
        return {
          selection: { kind: 'discrete_levels', level: 'off', label: 'Off' },
          wasAdjusted: false,
        };
      }
      const matched = capability.options.find((o) => o.value === sel.level);
      if (matched) {
        return {
          selection: { kind: 'discrete_levels', level: matched.value, label: matched.label },
          wasAdjusted: false,
        };
      }
      const fallback = getDefaultThinkingSelection(capability);
      return {
        selection: fallback,
        wasAdjusted: true,
        adjustmentReason: `Thinking level "${sel.level}" is not supported by this model; switched to ${formatThinkingSelectionShort(fallback)}.`,
      };
    }

    case 'token_budget': {
      const sel = candidate as Extract<ThinkingSelection, { kind: 'token_budget' }>;
      if (sel.mode === 'off') {
        if (capability.allowOff) {
          return {
            selection: { kind: 'token_budget', mode: 'off', label: 'Off' },
            wasAdjusted: false,
          };
        }
        const fallback = getDefaultThinkingSelection(capability);
        return {
          selection: fallback,
          wasAdjusted: true,
          adjustmentReason: `This model does not allow disabling thinking; switched to ${formatThinkingSelectionShort(fallback)}.`,
        };
      }
      if (sel.mode === 'auto') {
        if (capability.allowAuto) {
          return {
            selection: { kind: 'token_budget', mode: 'auto', label: 'Dynamic (Auto)' },
            wasAdjusted: false,
          };
        }
        const fallback = getDefaultThinkingSelection(capability);
        return {
          selection: fallback,
          wasAdjusted: true,
          adjustmentReason: `This model does not support automatic thinking budget; switched to ${formatThinkingSelectionShort(fallback)}.`,
        };
      }
      const rawTokens = sel.budgetTokens ?? capability.defaultBudgetTokens;
      const clamped = clampTokens(rawTokens, Math.max(1, capability.minTokens), capability.maxTokens);
      const preset = capability.presets.find((p) => p.value === clamped);
      return {
        selection: {
          kind: 'token_budget',
          mode: 'budget',
          budgetTokens: clamped,
          label: preset ? preset.label : `${clamped.toLocaleString()} tokens`,
        },
        wasAdjusted: clamped !== rawTokens,
        adjustmentReason:
          clamped !== rawTokens
            ? `Thinking budget adjusted to model limits (${clamped.toLocaleString()} tokens).`
            : undefined,
      };
    }

    case 'adaptive_effort': {
      const sel = candidate as Extract<ThinkingSelection, { kind: 'adaptive_effort' }>;
      if (!sel.enabled) {
        if (capability.allowOff) {
          return {
            selection: { kind: 'adaptive_effort', enabled: false, label: 'Disabled' },
            wasAdjusted: false,
          };
        }
        const fallback = getDefaultThinkingSelection(capability);
        return {
          selection: fallback,
          wasAdjusted: true,
          adjustmentReason: `Adaptive thinking cannot be disabled on this model; switched to ${formatThinkingSelectionShort(fallback)}.`,
        };
      }
      const matched = capability.effortOptions.find((o) => o.value === sel.effort);
      if (matched) {
        return {
          selection: {
            kind: 'adaptive_effort',
            enabled: true,
            effort: matched.value,
            label: `Adaptive · ${matched.label}`,
          },
          wasAdjusted: false,
        };
      }
      const fallback = getDefaultThinkingSelection(capability);
      return {
        selection: fallback,
        wasAdjusted: true,
        adjustmentReason: `Effort level "${sel.effort}" is not supported by this model; switched to ${formatThinkingSelectionShort(fallback)}.`,
      };
    }
  }
}

export function formatThinkingSelectionShort(selection: ThinkingSelection | undefined): string {
  if (!selection || selection.kind === 'unsupported') {
    return 'Not configurable';
  }
  return selection.label;
}

/**
 * Pure, provider-specific request payload builder.
 * Never returns a parameter for an unsupported capability.
 */
export function buildThinkingApiFragment(
  providerId: ProviderId,
  capability: ThinkingCapability,
  rawSelection: ThinkingSelection | undefined,
): Record<string, unknown> | null {
  const { selection } = validateThinkingSelection(capability, rawSelection);
  if (capability.kind === 'unsupported' || selection.kind === 'unsupported') {
    return null;
  }

  switch (capability.kind) {
    case 'discrete_levels': {
      const sel = selection as Extract<ThinkingSelection, { kind: 'discrete_levels' }>;
      if (capability.parameterType === 'gemini_thinking_level' && providerId === 'gemini') {
        return {
          thinkingConfig: {
            thinkingLevel: sel.level.toUpperCase(),
            includeThoughts: true,
          },
        };
      }
      if (capability.parameterType === 'openai_reasoning_effort' && providerId === 'openai') {
        return {
          reasoning: {
            effort: sel.level,
            summary: 'auto',
          },
        };
      }
      if (capability.parameterType === 'openrouter_reasoning_effort' && providerId === 'openrouter') {
        if (sel.level === 'off') {
          return { reasoning: { enabled: false } };
        }
        return {
          reasoning: {
            effort: sel.level,
          },
        };
      }
      return null;
    }

    case 'token_budget': {
      const sel = selection as Extract<ThinkingSelection, { kind: 'token_budget' }>;
      if (capability.parameterType === 'gemini_thinking_budget' && providerId === 'gemini') {
        if (sel.mode === 'off') {
          return {
            thinkingConfig: {
              thinkingBudget: 0,
              includeThoughts: false,
            },
          };
        }
        if (sel.mode === 'auto') {
          return {
            thinkingConfig: {
              thinkingBudget: -1,
              includeThoughts: true,
            },
          };
        }
        return {
          thinkingConfig: {
            thinkingBudget: sel.budgetTokens ?? capability.defaultBudgetTokens,
            includeThoughts: true,
          },
        };
      }

      if (capability.parameterType === 'claude_budget_tokens' && providerId === 'claude') {
        if (sel.mode === 'off') {
          return {
            thinking: {
              type: 'disabled',
            },
          };
        }
        const budget = sel.budgetTokens ?? capability.defaultBudgetTokens;
        return {
          thinking: {
            type: 'enabled',
            budget_tokens: budget,
          },
        };
      }

      if (capability.parameterType === 'openrouter_max_tokens' && providerId === 'openrouter') {
        if (sel.mode === 'off') {
          return { reasoning: { enabled: false } };
        }
        if (sel.mode === 'auto') {
          return { reasoning: { enabled: true } };
        }
        return {
          reasoning: {
            max_tokens: sel.budgetTokens ?? capability.defaultBudgetTokens,
          },
        };
      }
      return null;
    }

    case 'adaptive_effort': {
      const sel = selection as Extract<ThinkingSelection, { kind: 'adaptive_effort' }>;
      if (capability.parameterType === 'claude_adaptive_effort' && providerId === 'claude') {
        if (!sel.enabled) {
          return {
            thinking: {
              type: 'disabled',
            },
          };
        }
        return {
          thinking: {
            type: 'adaptive',
          },
          output_config: {
            effort: sel.effort ?? capability.defaultEffort,
          },
        };
      }
      return null;
    }
  }
}

export interface DiscoveredModelRawMeta {
  displayName?: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  geminiThinkingFlag?: boolean;
  openRouterSupportedParameters?: string[];
  description?: string;
}

/**
 * Resolves capabilities for dynamically discovered or manually entered model IDs:
 * 1. Exact built-in registry match
 * 2. Live API metadata (OpenRouter supported_parameters, Gemini thinking flag)
 * 3. Conservative model-family pattern inference
 * 4. Honest unsupported fallback when unknown
 */
export function resolveDiscoveredModel(
  providerId: ProviderId,
  modelId: string,
  source: 'discovered' | 'manual',
  rawMeta: DiscoveredModelRawMeta = {},
): ModelDefinition {
  const compositeId = makeCompositeModelId(providerId, modelId);
  const builtin = BUILTIN_MODEL_MAP.get(compositeId);
  const now = new Date().toISOString();

  if (builtin) {
    return {
      ...builtin,
      contextWindow: rawMeta.contextWindow ?? builtin.contextWindow,
      maxOutputTokens: rawMeta.maxOutputTokens ?? builtin.maxOutputTokens,
      displayName: rawMeta.displayName ?? builtin.displayName,
      description: rawMeta.description ?? builtin.description,
      updatedAt: now,
    };
  }

  const lower = modelId.toLowerCase();
  let thinkingCapability: ThinkingCapability = UNSUPPORTED_THINKING;

  if (providerId === 'gemini') {
    if (/gemini-[3-9](\.\d+)?-flash/.test(lower)) {
      thinkingCapability = {
        kind: 'discrete_levels',
        label: 'Thinking Level',
        parameterType: 'gemini_thinking_level',
        options: [
          { value: 'minimal', label: 'Minimal' },
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium' },
          { value: 'high', label: 'High' },
        ],
        defaultValue: 'medium',
        allowOff: false,
      };
    } else if (/gemini-[3-9](\.\d+)?/.test(lower)) {
      thinkingCapability = {
        kind: 'discrete_levels',
        label: 'Thinking Level',
        parameterType: 'gemini_thinking_level',
        options: [
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium' },
          { value: 'high', label: 'High' },
        ],
        defaultValue: 'medium',
        allowOff: false,
      };
    } else if (/gemini-2\.5-pro/.test(lower)) {
      thinkingCapability = {
        kind: 'token_budget',
        label: 'Thinking Budget',
        parameterType: 'gemini_thinking_budget',
        allowOff: false,
        allowAuto: true,
        minTokens: 128,
        maxTokens: 32_768,
        presets: [
          { value: 1024, label: 'Low (1,024 tokens)' },
          { value: 8192, label: 'Medium (8,192 tokens)' },
          { value: 24576, label: 'High (24,576 tokens)' },
        ],
        defaultMode: 'auto',
        defaultBudgetTokens: 8192,
      };
    } else if (/gemini-2\.5/.test(lower) || rawMeta.geminiThinkingFlag === true) {
      thinkingCapability = {
        kind: 'token_budget',
        label: 'Thinking Budget',
        parameterType: 'gemini_thinking_budget',
        allowOff: true,
        allowAuto: true,
        minTokens: 0,
        maxTokens: 24_576,
        presets: [
          { value: 1024, label: 'Low (1,024 tokens)' },
          { value: 8192, label: 'Medium (8,192 tokens)' },
          { value: 24576, label: 'High (24,576 tokens)' },
        ],
        defaultMode: 'auto',
        defaultBudgetTokens: 8192,
      };
    }
  } else if (providerId === 'claude') {
    if (/claude-(opus)-4-[6-9]|claude-(opus)-5/.test(lower)) {
      thinkingCapability = {
        kind: 'adaptive_effort',
        label: 'Adaptive Thinking Effort',
        parameterType: 'claude_adaptive_effort',
        allowOff: true,
        effortOptions: [
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium' },
          { value: 'high', label: 'High' },
          { value: 'max', label: 'Max' },
        ],
        defaultEnabled: true,
        defaultEffort: 'high',
      };
    } else if (/claude-(sonnet)-4-[6-9]|claude-(sonnet)-5/.test(lower)) {
      thinkingCapability = {
        kind: 'adaptive_effort',
        label: 'Adaptive Thinking Effort',
        parameterType: 'claude_adaptive_effort',
        allowOff: true,
        effortOptions: [
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium' },
          { value: 'high', label: 'High' },
        ],
        defaultEnabled: true,
        defaultEffort: 'medium',
      };
    } else if (/claude-(3-7|sonnet-4|opus-4|haiku-4-5)/.test(lower)) {
      thinkingCapability = {
        kind: 'token_budget',
        label: 'Extended Thinking Budget',
        parameterType: 'claude_budget_tokens',
        allowOff: true,
        allowAuto: false,
        minTokens: 1024,
        maxTokens: 32_000,
        presets: [
          { value: 2048, label: 'Low (2,048 tokens)' },
          { value: 8192, label: 'Medium (8,192 tokens)' },
          { value: 16000, label: 'High (16,000 tokens)' },
        ],
        defaultMode: 'off',
        defaultBudgetTokens: 8192,
      };
    }
  } else if (providerId === 'openai') {
    if (/^gpt-5/.test(lower)) {
      thinkingCapability = {
        kind: 'discrete_levels',
        label: 'Reasoning Effort',
        parameterType: 'openai_reasoning_effort',
        options: [
          { value: 'minimal', label: 'Minimal' },
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium' },
          { value: 'high', label: 'High' },
        ],
        defaultValue: 'medium',
        allowOff: false,
      };
    } else if (/^o[134](-|$)/.test(lower)) {
      thinkingCapability = {
        kind: 'discrete_levels',
        label: 'Reasoning Effort',
        parameterType: 'openai_reasoning_effort',
        options: [
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium' },
          { value: 'high', label: 'High' },
        ],
        defaultValue: 'medium',
        allowOff: false,
      };
    }
  } else if (providerId === 'openrouter') {
    const params = rawMeta.openRouterSupportedParameters ?? [];
    const supportsReasoning =
      params.includes('reasoning') || params.includes('include_reasoning');
    if (supportsReasoning) {
      thinkingCapability = {
        kind: 'discrete_levels',
        label: 'Reasoning Effort',
        parameterType: 'openrouter_reasoning_effort',
        options: [
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium' },
          { value: 'high', label: 'High' },
        ],
        defaultValue: 'medium',
        allowOff: true,
      };
    }
  }

  return {
    compositeId,
    providerId,
    modelId,
    displayName: rawMeta.displayName || modelId,
    contextWindow: rawMeta.contextWindow ?? 128_000,
    maxOutputTokens: rawMeta.maxOutputTokens ?? 16_384,
    supportsStreaming: true,
    supportsTools: true,
    supportsVision: false,
    source,
    thinkingCapability,
    description: rawMeta.description,
    updatedAt: now,
  };
}
