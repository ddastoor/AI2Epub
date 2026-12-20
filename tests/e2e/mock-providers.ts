import type { Page, Route } from '@playwright/test';

export interface CapturedApiCall {
  provider: 'gemini' | 'claude' | 'openai' | 'openrouter';
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | null;
}

export interface MockRouterController {
  calls: CapturedApiCall[];
  setForceError(
    config: { provider?: string; onlyKey?: string; status: number; message: string } | null,
  ): void;
  setSlowStream(delayMs: number): void;
}

function makeSseBody(events: string[]): string {
  return events.join('\n\n') + '\n\n';
}

/**
 * Installs deterministic mocked provider routes for Gemini, Claude, OpenAI, and OpenRouter
 * in Playwright so E2E tests verify exact outbound request payloads (including per-model
 * thinking/reasoning parameters) without spending real API credits.
 */
export async function installMockProviderRoutes(page: Page): Promise<MockRouterController> {
  const calls: CapturedApiCall[] = [];
  let forceError: { provider?: string; onlyKey?: string; status: number; message: string } | null = null;
  let slowStreamDelayMs = 0;

  const record = (
    provider: CapturedApiCall['provider'],
    route: Route,
  ): CapturedApiCall => {
    const req = route.request();
    let parsedBody: Record<string, unknown> | null = null;
    try {
      const raw = req.postData();
      if (raw) parsedBody = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      parsedBody = null;
    }
    const entry: CapturedApiCall = {
      provider,
      url: req.url(),
      method: req.method(),
      headers: req.headers(),
      body: parsedBody,
    };
    calls.push(entry);
    return entry;
  };

  // 1. Google Gemini
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const entry = record('gemini', route);
    if (entry.headers['x-goog-api-key'] === 'INVALID_KEY') {
      return route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ error: { message: 'API key not valid.' } }),
      });
    }
    if (
      forceError &&
      (!forceError.provider || forceError.provider === 'gemini') &&
      (!forceError.onlyKey || entry.headers['x-goog-api-key'] === forceError.onlyKey)
    ) {
      return route.fulfill({
        status: forceError.status,
        contentType: 'application/json',
        body: JSON.stringify({ error: { message: forceError.message } }),
      });
    }

    if (entry.method === 'GET' && entry.url.includes('/models')) {
      const key = entry.headers['x-goog-api-key'] || '';
      if (key === 'AIza-mock-key-2') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            models: [
              {
                name: 'models/gemini-2.5-pro',
                displayName: 'Gemini 2.5 Pro',
                inputTokenLimit: 1048576,
                outputTokenLimit: 65536,
                supportedGenerationMethods: ['generateContent'],
                thinking: true,
              },
              {
                name: 'models/gemini-2.5-flash-paid-only',
                displayName: 'Gemini 2.5 Flash (Key 2 Exclusive)',
                inputTokenLimit: 1048576,
                outputTokenLimit: 65536,
                supportedGenerationMethods: ['generateContent'],
                thinking: true,
              },
            ],
          }),
        });
      }

      if (entry.url.includes('pageToken=page2')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            models: [
              {
                name: 'models/gemini-2.0-flash',
                displayName: 'Gemini 2.0 Flash',
                inputTokenLimit: 1048576,
                outputTokenLimit: 8192,
                supportedGenerationMethods: ['generateContent'],
              },
              {
                name: 'models/gemini-2.5-flash-key1-live',
                displayName: 'Gemini 2.5 Flash (Key 1 Live)',
                inputTokenLimit: 1048576,
                outputTokenLimit: 65536,
                supportedGenerationMethods: ['generateContent'],
                thinking: true,
              },
            ],
          }),
        });
      }

      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          models: [
            {
              name: 'models/gemini-3-flash-preview',
              displayName: 'Gemini 3 Flash',
              inputTokenLimit: 1048576,
              outputTokenLimit: 65536,
              supportedGenerationMethods: ['generateContent'],
              thinking: true,
            },
            {
              name: 'models/gemini-2.5-pro',
              displayName: 'Gemini 2.5 Pro',
              inputTokenLimit: 1048576,
              outputTokenLimit: 65536,
              supportedGenerationMethods: ['generateContent'],
              thinking: true,
            },
            {
              name: 'models/text-embedding-004',
              displayName: 'Text Embedding 004',
              supportedGenerationMethods: ['embedContent'],
            },
          ],
          nextPageToken: 'page2',
        }),
      });
    }

    if (slowStreamDelayMs > 0) {
      await new Promise((r) => setTimeout(r, slowStreamDelayMs));
    }

    const genCfg = (entry.body?.generationConfig as Record<string, unknown> | undefined) ?? {};
    const thinkCfg = genCfg.thinkingConfig as Record<string, unknown> | undefined;
    const summaryLabel = thinkCfg ? JSON.stringify(thinkCfg) : 'none';

    const sse = makeSseBody([
      `data: ${JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'Analyzing query structure...', thought: true }] } }],
      })}`,
      `data: ${JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: `### Gemini Response\n\nReceived thinkingConfig: \`${summaryLabel}\`.  \nSecond line after hard break.\n\n---\n\n| Feature | Status |\n| --- | --- |\n| Streaming | Active |\n| Formula | $E = mc^2$ |\n\n\`\`\`ts\nexport const ok = true;\n\`\`\``,
                },
              ],
            },
            finishReason: 'STOP',
          },
        ],
        usageMetadata: {
          promptTokenCount: 42,
          candidatesTokenCount: 68,
          thoughtsTokenCount: thinkCfg ? 210 : 0,
          totalTokenCount: thinkCfg ? 320 : 110,
        },
      })}`,
    ]);

    return route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      body: sse,
    });
  });

  // 2. Anthropic Claude
  await page.route('https://api.anthropic.com/**', async (route) => {
    const entry = record('claude', route);
    if (entry.headers['x-api-key'] === 'INVALID_KEY') {
      return route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ error: { message: 'invalid x-api-key' } }),
      });
    }
    if (forceError && (!forceError.provider || forceError.provider === 'claude')) {
      return route.fulfill({
        status: forceError.status,
        contentType: 'application/json',
        body: JSON.stringify({ error: { message: forceError.message } }),
      });
    }

    if (entry.method === 'GET' && entry.url.includes('/models')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            { id: 'claude-opus-4-6', display_name: 'Claude Opus 4.6' },
            { id: 'claude-sonnet-4-6', display_name: 'Claude Sonnet 4.6' },
          ],
        }),
      });
    }

    const thinkingEcho = JSON.stringify({
      thinking: entry.body?.thinking ?? null,
      output_config: entry.body?.output_config ?? null,
    });

    const sse = makeSseBody([
      `event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { usage: { input_tokens: 55 } } })}`,
      `event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'Reviewing prior Gemini turn before replying.' } })}`,
      `event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text: `**Claude Continuation**: Verified history intact. Sent \`${thinkingEcho}\`.` } })}`,
      `event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 48 } })}`,
    ]);

    return route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      body: sse,
    });
  });

  // 3. OpenAI
  await page.route('https://api.openai.com/**', async (route) => {
    const entry = record('openai', route);
    if (forceError && (!forceError.provider || forceError.provider === 'openai')) {
      return route.fulfill({
        status: forceError.status,
        contentType: 'application/json',
        body: JSON.stringify({ error: { message: forceError.message } }),
      });
    }

    if (entry.method === 'GET' && entry.url.includes('/models')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [{ id: 'gpt-5' }, { id: 'o3' }, { id: 'gpt-4o' }],
        }),
      });
    }

    const reasoningEcho = JSON.stringify(entry.body?.reasoning ?? null);
    const sse = makeSseBody([
      `data: ${JSON.stringify({ type: 'response.output_text.delta', delta: `**OpenAI Critique**: Reasoning payload \`${reasoningEcho}\`. Display formula: $$a^2 + b^2 = c^2$$` })}`,
      `data: ${JSON.stringify({
        type: 'response.completed',
        response: {
          status: 'completed',
          usage: {
            input_tokens: 80,
            output_tokens: 52,
            total_tokens: 132,
            output_tokens_details: { reasoning_tokens: entry.body?.reasoning ? 340 : 0 },
          },
        },
      })}`,
    ]);

    return route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      body: sse,
    });
  });

  // 4. OpenRouter
  await page.route('https://openrouter.ai/**', async (route) => {
    const entry = record('openrouter', route);
    if (entry.method === 'GET' && entry.url.includes('/auth/key')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            label: 'Mock OpenRouter',
            limit: 25,
            limit_remaining: 18.75,
            usage: 6.25,
            usage_daily: 0.42,
            is_free_tier: false,
          },
        }),
      });
    }
    if (entry.method === 'GET' && entry.url.includes('/models')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: 'openai/o3',
              name: 'OpenAI o3 (OpenRouter)',
              context_length: 200000,
              supported_parameters: ['reasoning', 'temperature'],
            },
          ],
        }),
      });
    }

    const sse = makeSseBody([
      `data: ${JSON.stringify({
        choices: [{ delta: { content: `OpenRouter response with reasoning=${JSON.stringify(entry.body?.reasoning ?? null)}` } }],
        usage: { prompt_tokens: 30, completion_tokens: 20, total_tokens: 50, cost: 0.0024 },
      })}`,
      'data: [DONE]',
    ]);
    return route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      body: sse,
    });
  });

  return {
    calls,
    setForceError(cfg) {
      forceError = cfg;
    },
    setSlowStream(delayMs) {
      slowStreamDelayMs = delayMs;
    },
  };
}
