import { describe, expect, it } from 'vitest';
import {
  BUILTIN_MODELS,
  buildThinkingApiFragment,
  getDefaultThinkingSelection,
  getEffectiveThinkingCapability,
  resolveDiscoveredModel,
  validateThinkingSelection,
} from '@/core/models/capability-registry';
import { getProviderAdapter } from '@/core/providers';
import type { ModelDefinition, ThinkingSelection } from '@/core/types';

function findBuiltin(providerId: string, modelId: string): ModelDefinition {
  const m = BUILTIN_MODELS.find((x) => x.providerId === providerId && x.modelId === modelId);
  if (!m) throw new Error(`Missing builtin model ${providerId}::${modelId}`);
  return m;
}

describe('Per-Model Thinking Capabilities & Provider Request Mapping', () => {
  it('exposes exact model-specific thinking options and hides unsupported ones', () => {
    const g3Pro = findBuiltin('gemini', 'gemini-3-pro-preview');
    const g3Flash = findBuiltin('gemini', 'gemini-3-flash-preview');
    const g25Pro = findBuiltin('gemini', 'gemini-2.5-pro');
    const g25Flash = findBuiltin('gemini', 'gemini-2.5-flash');
    const g20Flash = findBuiltin('gemini', 'gemini-2.0-flash');

    const cap3Pro = getEffectiveThinkingCapability(g3Pro);
    const cap3Flash = getEffectiveThinkingCapability(g3Flash);
    const cap25Pro = getEffectiveThinkingCapability(g25Pro);
    const cap25Flash = getEffectiveThinkingCapability(g25Flash);
    const cap20 = getEffectiveThinkingCapability(g20Flash);

    expect(cap3Pro.kind).toBe('discrete_levels');
    if (cap3Pro.kind === 'discrete_levels') {
      expect(cap3Pro.options.map((o) => o.value)).toEqual(['low', 'medium', 'high']);
      expect(cap3Pro.options.some((o) => o.value === 'minimal')).toBe(false);
    }

    expect(cap3Flash.kind).toBe('discrete_levels');
    if (cap3Flash.kind === 'discrete_levels') {
      expect(cap3Flash.options.map((o) => o.value)).toEqual(['minimal', 'low', 'medium', 'high']);
    }

    // Gemini 2.5 Pro disallows Off (0), while 2.5 Flash allows Off (0)
    expect(cap25Pro.kind).toBe('token_budget');
    if (cap25Pro.kind === 'token_budget') {
      expect(cap25Pro.allowOff).toBe(false);
    }
    expect(cap25Flash.kind).toBe('token_budget');
    if (cap25Flash.kind === 'token_budget') {
      expect(cap25Flash.allowOff).toBe(true);
    }

    expect(cap20.kind).toBe('unsupported');
  });

  it('maps Gemini thinkingLevel and thinkingBudget into exact generationConfig.thinkingConfig payloads', () => {
    const adapter = getProviderAdapter('gemini');

    const g3Flash = findBuiltin('gemini', 'gemini-3-flash-preview');
    const req1 = adapter.buildChatHttpRequest({
      apiKey: 'AIza-test',
      model: g3Flash,
      messages: [{ role: 'user', content: 'Hello' }],
      thinkingCapability: g3Flash.thinkingCapability,
      thinkingSelection: { kind: 'discrete_levels', level: 'minimal', label: 'Minimal' },
    });
    expect(req1.headers['x-goog-api-key']).toBe('AIza-test');
    expect(req1.body.generationConfig).toEqual({
      thinkingConfig: { thinkingLevel: 'MINIMAL', includeThoughts: true },
    });

    const g25Pro = findBuiltin('gemini', 'gemini-2.5-pro');
    const req2 = adapter.buildChatHttpRequest({
      apiKey: 'AIza-test',
      model: g25Pro,
      messages: [{ role: 'user', content: 'Solve this' }],
      thinkingCapability: g25Pro.thinkingCapability,
      thinkingSelection: { kind: 'token_budget', mode: 'budget', budgetTokens: 8192, label: 'Medium' },
    });
    expect(req2.body.generationConfig).toEqual({
      thinkingConfig: { thinkingBudget: 8192, includeThoughts: true },
    });

    // Non-thinking model must NEVER receive thinkingConfig
    const g20 = findBuiltin('gemini', 'gemini-2.0-flash');
    const req3 = adapter.buildChatHttpRequest({
      apiKey: 'AIza-test',
      model: g20,
      messages: [{ role: 'user', content: 'Hi' }],
      thinkingCapability: g20.thinkingCapability,
      thinkingSelection: { kind: 'discrete_levels', level: 'high', label: 'High' },
    });
    expect(req3.body.generationConfig).toBeUndefined();
    expect(req3.thinkingApiFragment).toBeNull();
  });

  it('maps Claude adaptive effort (4.6) vs token budget (4.5) and omits on Claude 3.5 Haiku', () => {
    const adapter = getProviderAdapter('claude');

    const opus46 = findBuiltin('claude', 'claude-opus-4-6');
    const reqAdaptive = adapter.buildChatHttpRequest({
      apiKey: 'sk-ant-test',
      model: opus46,
      messages: [{ role: 'user', content: 'Analyze' }],
      thinkingCapability: opus46.thinkingCapability,
      thinkingSelection: { kind: 'adaptive_effort', enabled: true, effort: 'max', label: 'Adaptive · Max' },
    });
    expect(reqAdaptive.headers['anthropic-dangerous-direct-browser-access']).toBe('true');
    expect(reqAdaptive.body.thinking).toEqual({ type: 'adaptive' });
    expect(reqAdaptive.body.output_config).toEqual({ effort: 'max' });

    // Sonnet 4.6 does NOT support "max", so validating "max" falls back cleanly to "medium"
    const sonnet46 = findBuiltin('claude', 'claude-sonnet-4-6');
    const validatedSonnet = validateThinkingSelection(sonnet46.thinkingCapability, {
      kind: 'adaptive_effort',
      enabled: true,
      effort: 'max',
      label: 'Adaptive · Max',
    });
    expect(validatedSonnet.wasAdjusted).toBe(true);
    expect(validatedSonnet.selection).toEqual({
      kind: 'adaptive_effort',
      enabled: true,
      effort: 'medium',
      label: 'Adaptive · Medium',
    });

    // Claude Sonnet 4.5 manual budget_tokens auto-ensures max_tokens > budget_tokens
    const sonnet45 = findBuiltin('claude', 'claude-sonnet-4-5-20250929');
    const reqBudget = adapter.buildChatHttpRequest({
      apiKey: 'sk-ant-test',
      model: sonnet45,
      messages: [{ role: 'user', content: 'Deep dive' }],
      thinkingCapability: sonnet45.thinkingCapability,
      thinkingSelection: { kind: 'token_budget', mode: 'budget', budgetTokens: 16000, label: 'High' },
      maxOutputTokens: 8192,
    });
    expect(reqBudget.body.thinking).toEqual({ type: 'enabled', budget_tokens: 16000 });
    expect(Number(reqBudget.body.max_tokens)).toBeGreaterThan(16000);

    // Claude 3.5 Haiku unsupported -> never sends thinking field
    const haiku = findBuiltin('claude', 'claude-3-5-haiku-20241022');
    const reqHaiku = adapter.buildChatHttpRequest({
      apiKey: 'sk-ant-test',
      model: haiku,
      messages: [{ role: 'user', content: 'Quick' }],
      thinkingCapability: haiku.thinkingCapability,
      thinkingSelection: { kind: 'adaptive_effort', enabled: true, effort: 'high', label: 'High' },
    });
    expect(reqHaiku.body.thinking).toBeUndefined();
    expect(reqHaiku.body.output_config).toBeUndefined();
  });

  it('maps OpenAI reasoning.effort and OpenRouter unified reasoning parameters accurately', () => {
    const openaiAdapter = getProviderAdapter('openai');
    const gpt5 = findBuiltin('openai', 'gpt-5');
    const gpt4o = findBuiltin('openai', 'gpt-4o');

    const reqGpt5 = openaiAdapter.buildChatHttpRequest({
      apiKey: 'sk-openai-test',
      model: gpt5,
      messages: [{ role: 'user', content: 'Critique' }],
      thinkingCapability: gpt5.thinkingCapability,
      thinkingSelection: { kind: 'discrete_levels', level: 'high', label: 'High' },
    });
    expect(reqGpt5.url).toBe('https://api.openai.com/v1/responses');
    expect(reqGpt5.body.reasoning).toEqual({ effort: 'high', summary: 'auto' });

    const reqGpt4o = openaiAdapter.buildChatHttpRequest({
      apiKey: 'sk-openai-test',
      model: gpt4o,
      messages: [{ role: 'user', content: 'Hi' }],
      thinkingCapability: gpt4o.thinkingCapability,
      thinkingSelection: { kind: 'discrete_levels', level: 'high', label: 'High' },
    });
    expect(reqGpt4o.body.reasoning).toBeUndefined();

    // OpenRouter dynamic discovery from supported_parameters
    const discoveredReasoning = resolveDiscoveredModel('openrouter', 'x-ai/grok-reasoning-new', 'discovered', {
      openRouterSupportedParameters: ['temperature', 'reasoning'],
    });
    expect(discoveredReasoning.thinkingCapability.kind).toBe('discrete_levels');

    const discoveredPlain = resolveDiscoveredModel('openrouter', 'mistralai/mistral-small', 'discovered', {
      openRouterSupportedParameters: ['temperature', 'top_p'],
    });
    expect(discoveredPlain.thinkingCapability.kind).toBe('unsupported');

    const orAdapter = getProviderAdapter('openrouter');
    const reqOr = orAdapter.buildChatHttpRequest({
      apiKey: 'sk-or-test',
      model: discoveredReasoning,
      messages: [{ role: 'user', content: 'Reason' }],
      thinkingCapability: discoveredReasoning.thinkingCapability,
      thinkingSelection: { kind: 'discrete_levels', level: 'low', label: 'Low' },
    });
    expect(reqOr.body.reasoning).toEqual({ effort: 'low' });
  });

  it('gracefully handles outdated or invalid saved thinking preferences on model switch', () => {
    const g25Pro = findBuiltin('gemini', 'gemini-2.5-pro');
    // Attempt to restore "off" on 2.5 Pro (which disallows off)
    const offSelection: ThinkingSelection = { kind: 'token_budget', mode: 'off', label: 'Off' };
    const validated = validateThinkingSelection(g25Pro.thinkingCapability, offSelection);
    expect(validated.wasAdjusted).toBe(true);
    expect(validated.selection).toEqual(getDefaultThinkingSelection(g25Pro.thinkingCapability));

    const frag = buildThinkingApiFragment('gemini', g25Pro.thinkingCapability, offSelection);
    expect(frag).toEqual({ thinkingConfig: { thinkingBudget: -1, includeThoughts: true } });
  });
});
