import { describe, expect, it } from 'vitest';
import {
  accumulateAccountLocalUsage,
  computeTurnCost,
  formatUsd,
  pickLighterModelForQuotaRecovery,
} from '@/core/usage/pricing-and-usage';
import { classifyHttpError } from '@/core/providers/provider-adapter';
import { resolveDiscoveredModel } from '@/core/models/capability-registry';

describe('Usage Tracking, Cost Estimation, and Out-of-Credits Quota Recovery', () => {
  it('computes accurate per-provider costs (exact on OpenRouter, separate thinking tokens on Gemini, inclusive on OpenAI/Claude)', () => {
    // 1. OpenRouter exact cost returned by API always wins
    const orCost = computeTurnCost('openrouter', 'openai/o3', {
      inputTokens: 1000,
      outputTokens: 500,
      exactCostUsd: 0.0123,
    });
    expect(orCost.isExact).toBe(true);
    expect(orCost.costUsd).toBe(0.0123);

    // 2. Gemini: thoughtsTokenCount is billed separately at output rate (2.5-pro: $1.25/M in, $10/M out)
    const gemCost = computeTurnCost('gemini', 'gemini-2.5-pro', {
      inputTokens: 100_000,
      outputTokens: 10_000,
      reasoningTokens: 40_000,
    });
    expect(gemCost.isExact).toBe(false);
    // 0.1 * 1.25 + (0.01 + 0.04) * 10 = 0.125 + 0.5 = 0.625
    expect(gemCost.costUsd).toBeCloseTo(0.625, 6);

    // 3. OpenAI: output_tokens already includes reasoning_tokens (gpt-5: $1.25/M in, $10/M out)
    const oaiCost = computeTurnCost('openai', 'gpt-5', {
      inputTokens: 100_000,
      outputTokens: 50_000,
      reasoningTokens: 40_000,
    });
    expect(oaiCost.isExact).toBe(false);
    // 0.1 * 1.25 + 0.05 * 10 = 0.125 + 0.5 = 0.625 (NOT double-counted!)
    expect(oaiCost.costUsd).toBeCloseTo(0.625, 6);

    // 4. Unknown / unpublished preview model returns undefined cost honestly
    const unknownCost = computeTurnCost('gemini', 'gemini-99-mystery-preview', {
      inputTokens: 1000,
      outputTokens: 1000,
    });
    expect(unknownCost.costUsd).toBeUndefined();
    expect(formatUsd(0.0042)).toBe('$0.0042');
    expect(formatUsd(18.75)).toBe('$18.75');
  });

  it('classifies HTTP 402 and credit-exhaustion messages as out_of_credits', () => {
    const or402 = classifyHttpError('OpenRouter', 402, JSON.stringify({ error: { message: 'Insufficient credits' } }));
    expect(or402.code).toBe('out_of_credits');

    const claudeLow = classifyHttpError(
      'Anthropic Claude',
      400,
      JSON.stringify({ error: { message: 'Your credit balance is too low to access the Anthropic API.' } }),
    );
    expect(claudeLow.code).toBe('out_of_credits');

    const openaiQuota = classifyHttpError(
      'OpenAI',
      429,
      JSON.stringify({ error: { message: 'You exceeded your current quota, please check your plan and billing details.' } }),
    );
    expect(openaiQuota.code).toBe('out_of_credits');
  });

  it('picks the best lighter model available on the key for quota/credit recovery', () => {
    const geminiModels = [
      resolveDiscoveredModel('gemini', 'gemini-4-carbon', 'discovered'),
      resolveDiscoveredModel('gemini', 'gemini-2.5-pro', 'discovered'),
      resolveDiscoveredModel('gemini', 'gemini-2.5-flash', 'discovered'),
      resolveDiscoveredModel('gemini', 'gemini-2.5-flash-lite', 'discovered'),
    ];
    const picked = pickLighterModelForQuotaRecovery('gemini', 'gemini-4-carbon', geminiModels);
    expect(picked?.modelId).toBe('gemini-2.5-flash-lite');

    const claudeModels = [
      resolveDiscoveredModel('claude', 'claude-opus-4-6', 'discovered'),
      resolveDiscoveredModel('claude', 'claude-sonnet-4-6', 'discovered'),
      resolveDiscoveredModel('claude', 'claude-3-5-haiku-20241022', 'discovered'),
    ];
    expect(pickLighterModelForQuotaRecovery('claude', 'claude-opus-4-6', claudeModels)?.modelId).toBe(
      'claude-3-5-haiku-20241022',
    );
  });

  it('accumulates local usage stats across turns cleanly', () => {
    const s1 = accumulateAccountLocalUsage(
      undefined,
      { inputTokens: 100, outputTokens: 200, reasoningTokens: 500 },
      { costUsd: 0.005, isExact: false },
      '2026-12-20T10:00:00.000Z',
    );
    const s2 = accumulateAccountLocalUsage(
      s1,
      { inputTokens: 300, outputTokens: 400, reasoningTokens: 0 },
      { costUsd: 0.01, isExact: true },
      '2026-12-20T10:01:00.000Z',
    );
    expect(s2.totalRequests).toBe(2);
    expect(s2.totalInputTokens).toBe(400);
    expect(s2.totalOutputTokens).toBe(600);
    expect(s2.totalReasoningTokens).toBe(500);
    expect(s2.totalEstimatedCostUsd).toBeCloseTo(0.015, 6);
    expect(s2.lastQueryCostUsd).toBe(0.01);
    expect(s2.lastQueryIsExactCost).toBe(true);
  });
});
