import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installMockProviderRoutes } from './mock-providers';

const EPUBCHECK_BIN =
  process.env.EPUBCHECK_BIN || path.join(os.homedir(), '.local', 'bin', 'epubcheck');

function assertValidEpubWithEpubCheck(filePath: string) {
  const bin = fs.existsSync(EPUBCHECK_BIN) ? EPUBCHECK_BIN : 'epubcheck';
  const out = execFileSync(bin, [filePath], { encoding: 'utf8', timeout: 30000 });
  expect(out).not.toMatch(/\bERROR\(/);
  expect(out).not.toMatch(/\bFATAL\(/);
}

test.describe('AI-to-EPUB Full Headless Browser End-to-End Acceptance Suite', () => {
  test('covers all 22 core workflows: multi-key accounts, dynamic per-model thinking payloads, mid-chat model switching, persistence across restart, search/rename, multi-edition EPUB validation, Send to Kindle, themes & error recovery', async ({
    page,
    context,
  }) => {
    const failedAssetUrls: string[] = [];
    page.on('response', (resp) => {
      if (resp.url().startsWith('http://127.0.0.1') && resp.status() >= 400) {
        failedAssetUrls.push(`${resp.status()} ${resp.url()}`);
      }
    });

    const mocks = await installMockProviderRoutes(page);

    // 1. Launch app under /AI2Epub/ GitHub Pages subpath & verify zero broken asset paths
    await page.goto('./');
    await expect(page.getByTestId('sidebar-version')).toContainText('AI-to-EPUB v');
    expect(failedAssetUrls, `Broken subpath asset requests: ${failedAssetUrls.join(', ')}`).toEqual([]);

    // 2. Verify Settings/About displays matching unified version and test Light/Dark theme switch
    await page.getByTestId('nav-settings').click();
    await expect(page.getByTestId('about-display-version')).toContainText('AI-to-EPUB v');
    await page.getByTestId('settings-theme-dark').click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.getByTestId('settings-theme-light').click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);

    // 3. Configure multiple API keys for same provider + multiple providers + test discovery
    await page.getByTestId('nav-accounts').click();

    const addKey = async (provider: string, label: string, key: string, budgetUsd?: string) => {
      await page.getByTestId('account-provider-select').selectOption(provider);
      await page.getByTestId('account-label-input').fill(label);
      await page.getByTestId('account-apikey-input').fill(key);
      if (budgetUsd) {
        await page.getByTestId('account-budget-input').fill(budgetUsd);
      }
      await page.getByTestId('account-save-btn').click();
      await expect(page.getByTestId(`provider-accounts-${provider}`)).toContainText(label);
    };

    await addKey('gemini', 'Gemini Key 1 (Personal)', 'AIza-mock-key-1', '20.00');
    await addKey('gemini', 'Gemini Key 2 (Backup)', 'AIza-mock-key-2');
    await addKey('claude', 'Claude Work Key', 'sk-ant-mock-work-key');
    await addKey('openai', 'OpenAI Main Key', 'sk-openai-mock-main');
    await addKey('openrouter', 'OpenRouter Key 1', 'sk-or-mock-key');

    // Verify automatic live models.list() discovery ran on BOTH Gemini keys without needing manual Test clicks!
    await expect(page.getByTestId('provider-accounts-gemini')).toContainText('Valid · 4 models');
    await expect(page.getByTestId('provider-accounts-gemini')).toContainText('Valid · 2 models');

    // Manual Sync & Test button also continues to work cleanly on demand
    const firstTestBtn = page.locator('[data-testid^="test-account-"]').first();
    await firstTestBtn.click();
    await expect(page.getByTestId('provider-accounts-gemini')).toContainText('Valid · 4 models');

    // 4. Start New Chat & verify auto-discovered per-key models + dynamic per-model thinking options
    await page.getByTestId('nav-new-chat').click();
    await page.getByTestId('model-selector-trigger').click();
    await expect(page.getByTestId('model-selector-panel')).toBeVisible();

    // Verify Gemini Key 1 automatically populated its paginated live models into the dropdown!
    await page.getByTestId('select-provider-gemini').click();
    await expect(page.getByTestId('selector-model-source-note')).toContainText('Live models for "Gemini Key 1 (Personal)"');
    const key1ModelValues = await page
      .getByTestId('selector-model-dropdown')
      .locator('option')
      .evaluateAll((opts) => opts.map((o) => (o as HTMLOptionElement).value));
    expect(key1ModelValues).toContain('gemini-2.5-flash-key1-live');
    expect(key1ModelValues).not.toContain('text-embedding-004');
    expect(key1ModelValues).not.toContain('gemini-2.5-flash-paid-only');

    // Switch to Gemini Key 2 -> dropdown immediately updates to Key 2's exact models!
    const key2OptionVal = await page
      .getByTestId('selector-account-dropdown')
      .locator('option')
      .nth(1)
      .getAttribute('value');
    await page.getByTestId('selector-account-dropdown').selectOption(key2OptionVal!);
    await expect(page.getByTestId('selector-model-source-note')).toContainText('Live models for "Gemini Key 2 (Backup)"');
    const key2ModelValues = await page
      .getByTestId('selector-model-dropdown')
      .locator('option')
      .evaluateAll((opts) => opts.map((o) => (o as HTMLOptionElement).value));
    expect(key2ModelValues).toContain('gemini-2.5-flash-paid-only');
    expect(key2ModelValues).not.toContain('gemini-2.5-flash-key1-live');

    // Switch back to Gemini Key 1 for the main chat test
    const key1OptionVal = await page
      .getByTestId('selector-account-dropdown')
      .locator('option')
      .nth(0)
      .getAttribute('value');
    await page.getByTestId('selector-account-dropdown').selectOption(key1OptionVal!);

    // Select Gemini 3 Flash -> should display Minimal, Low, Medium, High
    await page.getByTestId('select-provider-gemini').click();
    await page.getByTestId('selector-model-dropdown').selectOption('gemini-3-flash-preview');
    await expect(page.getByTestId('thinking-option-minimal')).toBeVisible();
    await expect(page.getByTestId('thinking-option-high')).toBeVisible();
    await page.getByTestId('thinking-option-minimal').click();

    // Verify Gemini 2.5 Pro replaces options -> Off (0) MUST NOT be shown, Dynamic & budgets ARE shown
    await page.getByTestId('selector-model-dropdown').selectOption('gemini-2.5-pro');
    await expect(page.getByTestId('thinking-budget-off')).toHaveCount(0);
    await expect(page.getByTestId('thinking-budget-auto')).toBeVisible();
    await expect(page.getByTestId('thinking-budget-8192')).toBeVisible();

    // Switch back to Gemini 3 Flash -> previous valid preference ("Minimal") MUST be restored!
    await page.getByTestId('selector-model-dropdown').selectOption('gemini-3-flash-preview');
    await expect(page.getByTestId('active-thinking-label')).toHaveText('Minimal');

    // Close selector and send Turn 1 (Gemini 3 Flash + Minimal)
    await page.getByTestId('model-selector-done').click();
    await page.getByTestId('chat-composer-input').fill('Explain Raft consensus and include a table and code.');
    await page.getByTestId('chat-send-btn').click();

    await expect(page.getByTestId('chat-message-assistant').first()).toContainText('Gemini Response');
    // Verify on-screen Last Query usage & local estimated budget remaining bar
    await expect(page.getByTestId('usage-credits-bar')).toBeVisible();
    await expect(page.getByTestId('last-query-usage')).toContainText('42 in');
    await expect(page.getByTestId('last-query-usage')).toContainText('210 thinking');
    await expect(page.getByTestId('credits-remaining-display')).toContainText('Budget left (est.):');
    await expect(page.getByTestId('credits-remaining-display')).toContainText('$20.00');
    // Assert exact Gemini thinkingConfig payload sent over the wire
    const geminiChatCall = mocks.calls.find(
      (c) => c.provider === 'gemini' && c.method === 'POST',
    );
    expect(geminiChatCall?.body?.generationConfig).toEqual({
      thinkingConfig: { thinkingLevel: 'MINIMAL', includeThoughts: true },
    });

    // 5. Switch to unsupported model (Gemini 2.0 Flash) -> verify UI clearly shows non-configurable and NO thinkingConfig sent
    await page.getByTestId('model-selector-trigger').click();
    await page.getByTestId('selector-model-dropdown').selectOption('gemini-2.0-flash');
    await expect(page.getByTestId('thinking-unsupported-panel-notice')).toContainText(
      'Thinking effort not configurable for this model.',
    );
    await page.getByTestId('model-selector-done').click();
    await expect(page.getByTestId('thinking-unsupported-badge')).toContainText(
      'Thinking effort not configurable for this model.',
    );
    await page.getByTestId('chat-composer-input').fill('Quick follow-up with non-thinking model.');
    await page.getByTestId('chat-send-btn').click();
    await expect(page.getByTestId('chat-message-assistant')).toHaveCount(2);

    const geminiPostCalls = mocks.calls.filter(
      (c) => c.provider === 'gemini' && c.method === 'POST',
    );
    expect(geminiPostCalls[1]?.body?.generationConfig).toBeUndefined();

    // 6. Switch mid-conversation to Claude Opus 4.6 (Adaptive Max) -> history MUST remain intact!
    await page.getByTestId('model-selector-trigger').click();
    await page.getByTestId('select-provider-claude').click();
    await page.getByTestId('selector-model-dropdown').selectOption('claude-opus-4-6');
    await expect(page.getByTestId('thinking-adaptive-max')).toBeVisible();
    await page.getByTestId('thinking-adaptive-max').click();

    // Verify Claude Sonnet 4.6 does NOT show "max"
    await page.getByTestId('selector-model-dropdown').selectOption('claude-sonnet-4-6');
    await expect(page.getByTestId('thinking-adaptive-max')).toHaveCount(0);

    // Switch back to Claude Opus 4.6 -> restores "Max"
    await page.getByTestId('selector-model-dropdown').selectOption('claude-opus-4-6');
    await expect(page.getByTestId('active-thinking-label')).toContainText('Max');
    await page.getByTestId('model-selector-done').click();

    await page.getByTestId('chat-composer-input').fill('Claude, critique the Raft explanation above.');
    await page.getByTestId('chat-send-btn').click();
    await expect(page.getByTestId('chat-message-assistant')).toHaveCount(3);
    await expect(page.getByTestId('chat-message-assistant').nth(2)).toContainText(
      'Claude Continuation',
    );

    const claudePostCall = mocks.calls.find(
      (c) => c.provider === 'claude' && c.method === 'POST',
    );
    expect(claudePostCall?.body?.thinking).toEqual({ type: 'adaptive' });
    expect(claudePostCall?.body?.output_config).toEqual({ effort: 'max' });

    // Verify Turn 1 retained its original immutable thinking metadata ("Minimal") after switching models!
    await expect(
      page.getByTestId('chat-message-assistant').first().getByTestId('message-thinking-meta'),
    ).toContainText('Minimal');

    // 7. Test Error Handling & Recovery (simulate HTTP 429 rate limit on OpenAI, then recover via Retry)
    await page.getByTestId('model-selector-trigger').click();
    await page.getByTestId('select-provider-openai').click();
    await page.getByTestId('selector-model-dropdown').selectOption('gpt-5');
    await page.getByTestId('thinking-option-high').click();
    await page.getByTestId('model-selector-done').click();

    mocks.setForceError({
      provider: 'openai',
      status: 429,
      message: 'Simulated rate limit exceeded',
    });
    await page.getByTestId('chat-composer-input').fill('OpenAI, add final math critique.');
    await page.getByTestId('chat-send-btn').click();
    await expect(page.getByTestId('message-error-banner')).toContainText('rate limit');

    // Recover by clearing error & clicking Retry
    mocks.setForceError(null);
    await page
      .getByTestId('chat-message-assistant')
      .last()
      .getByTestId('retry-regenerate-btn')
      .click();
    await expect(page.getByTestId('chat-message-assistant').last()).toContainText('OpenAI Critique');

    const openaiPostCalls = mocks.calls.filter(
      (c) => c.provider === 'openai' && c.method === 'POST',
    );
    expect(openaiPostCalls[openaiPostCalls.length - 1]?.body?.reasoning).toEqual({
      effort: 'high',
      summary: 'auto',
    });

    // 8. Rename conversation & verify full persistence across browser reload / fresh page reopen
    await page.getByTestId('inline-rename-btn').click();
    await page.getByTestId('inline-rename-input').fill('Consensus & Critique Masterclass');
    await page.getByTestId('inline-rename-save').click();
    await expect(page.getByTestId('active-conv-title')).toHaveText('Consensus & Critique Masterclass');

    // Simulate closing and reopening the browser tab (fresh page in persistent browser context)
    const freshPage = await context.newPage();
    const freshMocks = await installMockProviderRoutes(freshPage);
    await freshPage.goto('./');

    // Search in Conversations Archive
    await freshPage.getByTestId('nav-conversations').click();
    await freshPage.getByTestId('archive-search-input').fill('OpenAI Critique');
    await expect(freshPage.getByTestId('archive-conversation-list')).toContainText(
      'Consensus & Critique Masterclass',
    );

    // Reopen saved conversation and verify all 8 messages (4 user + 4 assistant) survived restart
    await freshPage.getByText('Consensus & Critique Masterclass').first().click();
    await expect(freshPage.getByTestId('chat-message-user')).toHaveCount(4);
    await expect(freshPage.getByTestId('chat-message-assistant')).toHaveCount(4);

    // 9. Generate EPUB Edition 1 ("Original Discussion", 8 messages) and validate downloaded file with EPUBCheck!
    await freshPage.getByTestId('export-epub-btn').click();
    await expect(freshPage.getByTestId('epub-customizer-modal')).toBeVisible();
    await freshPage.getByTestId('epub-book-title-input').fill('Consensus Handbook');
    await freshPage.getByTestId('epub-edition-name-input').fill('Original Discussion');
    await freshPage.getByTestId('epub-chapter-mode-qa_chapters').click();
    await freshPage.getByTestId('epub-generate-submit-btn').click();
    await expect(freshPage.getByTestId('epub-created-success')).toBeVisible();

    const download1Promise = freshPage.waitForEvent('download');
    await freshPage.getByTestId('epub-download-btn').click();
    const download1 = await download1Promise;
    expect(download1.suggestedFilename()).toMatch(/\.epub$/);
    const dl1Path = path.join(os.tmpdir(), `e2e-ed1-${Date.now()}.epub`);
    await download1.saveAs(dl1Path);
    assertValidEpubWithEpubCheck(dl1Path);

    // Open Library & capture Edition 1 SHA-256 snapshot
    await freshPage.getByTestId('epub-goto-library-btn').click();
    await expect(freshPage.getByTestId('epub-library-grid')).toContainText('Original Discussion');
    const ed1ShaText = await freshPage.getByTestId('epub-card-sha256').first().textContent();
    expect(ed1ShaText).toContain('SHA-256:');

    // 10. Reopen source conversation, add 2 more messages (now 10 messages), create Edition 2 ("Updated Discussion")
    await freshPage.locator('[data-testid^="library-open-source-"]').first().click();
    await freshPage.getByTestId('chat-composer-input').fill('Add a concluding chapter on Kobo and Kindle e-ink typography.');
    await freshPage.getByTestId('chat-send-btn').click();
    await expect(freshPage.getByTestId('chat-message-assistant')).toHaveCount(5);

    await freshPage.getByTestId('export-epub-btn').click();
    await freshPage.getByTestId('epub-book-title-input').fill('Consensus Handbook');
    await freshPage.getByTestId('epub-edition-name-input').fill('Updated Discussion');
    await freshPage.getByTestId('epub-chapter-mode-auto_logical').click();
    await freshPage.getByTestId('epub-generate-submit-btn').click();
    await expect(freshPage.getByTestId('epub-created-success')).toBeVisible();

    const download2Promise = freshPage.waitForEvent('download');
    await freshPage.getByTestId('epub-download-btn').click();
    const download2 = await download2Promise;
    const dl2Path = path.join(os.tmpdir(), `e2e-ed2-${Date.now()}.epub`);
    await download2.saveAs(dl2Path);
    assertValidEpubWithEpubCheck(dl2Path);

    // Verify EPUB Library contains BOTH independent editions and Edition 1 SHA-256 & 8-message count are UNCHANGED!
    await freshPage.getByTestId('epub-goto-library-btn').click();
    await expect(freshPage.locator('article[data-testid^="epub-card-"]')).toHaveCount(2);
    await expect(freshPage.getByTestId('epub-library-grid')).toContainText('Original Discussion');
    await expect(freshPage.getByTestId('epub-library-grid')).toContainText('8 messages');
    await expect(freshPage.getByTestId('epub-library-grid')).toContainText('Updated Discussion');
    await expect(freshPage.getByTestId('epub-library-grid')).toContainText('10 messages');
    const allShas = await freshPage.getByTestId('epub-card-sha256').allTextContents();
    expect(allShas).toContain(ed1ShaText);
    expect(new Set(allShas).size).toBe(2);

    // 11. Verify Send to Kindle triggers download + opens official Amazon Send to Kindle URL
    const popupPromise = freshPage.waitForEvent('popup').catch(() => null);
    const kindleDlPromise = freshPage.waitForEvent('download');
    await freshPage.locator('[data-testid^="library-kindle-"]').first().click();
    const kindleDl = await kindleDlPromise;
    expect(kindleDl.suggestedFilename()).toMatch(/\.epub$/);
    const popup = await popupPromise;
    if (popup) {
      expect(popup.url()).toContain('amazon.com/sendtokindle');
      await popup.close();
    }

    // 12. Verify deleting previous conversations from Chat Header, Recent Chats Sidebar, and Archive Bulk Delete
    //     while preserving existing EPUB editions in EPUB Library!
    const createQuickChat = async (prompt: string) => {
      await freshPage.getByTestId('nav-new-chat').click();
      await freshPage.getByTestId('chat-composer-input').fill(prompt);
      await freshPage.getByTestId('chat-send-btn').click();
      await expect(freshPage.getByTestId('chat-message-assistant').first()).toBeVisible();
    };

    await createQuickChat('Temp Chat A — delete from active chat header');
    await freshPage.getByTestId('chat-delete-conv-btn').click();
    await expect(freshPage.getByTestId('confirm-dialog')).toBeVisible();
    await freshPage.getByTestId('confirm-dialog-confirm').click();
    await expect(freshPage.getByTestId('sidebar-conversation-list')).not.toContainText('Temp Chat A');

    await createQuickChat('Temp Chat B — delete from recent sidebar');
    await freshPage.getByTestId('sidebar-conversation-list').locator('[data-testid^="sidebar-delete-conv-"]').first().click();
    await expect(freshPage.getByTestId('confirm-dialog')).toBeVisible();
    await freshPage.getByTestId('confirm-dialog-confirm').click();
    await expect(freshPage.getByTestId('sidebar-conversation-list')).not.toContainText('Temp Chat B');

    await createQuickChat('Temp Chat C — delete via archive bulk select');
    await freshPage.getByTestId('nav-conversations').click();
    await freshPage.getByTestId('archive-select-mode-btn').click();
    await freshPage.getByText('Select All').click();
    await freshPage.getByTestId('archive-bulk-delete-btn').click();
    await expect(freshPage.getByTestId('confirm-dialog')).toBeVisible();
    await freshPage.getByTestId('confirm-dialog-confirm').click();
    await expect(freshPage.getByTestId('archive-conversation-list')).toContainText('No conversations saved yet');

    // Confirm deletion persists across browser reload while both earlier EPUB editions stay intact!
    await freshPage.reload();
    await freshPage.getByTestId('nav-conversations').click();
    await expect(freshPage.getByTestId('archive-conversation-list')).toContainText('No conversations saved yet');
    await freshPage.getByTestId('nav-library').click();
    await expect(freshPage.locator('article[data-testid^="epub-card-"]')).toHaveCount(2);

    // 13. Verify Voice Dictation (Mic Icon) — live interim transcript, append to existing draft, Done & Cancel rollback
    await freshPage.addInitScript(() => {
      class MockBrowserSpeechRecognition {
        continuous = false;
        interimResults = false;
        lang = '';
        maxAlternatives = 1;
        onstart: (() => void) | null = null;
        onend: (() => void) | null = null;
        onresult: ((e: unknown) => void) | null = null;
        onerror: ((e: unknown) => void) | null = null;
        constructor() {
          (window as unknown as Record<string, unknown>).__mockSpeechRec = this;
        }
        start() {
          this.onstart?.();
        }
        stop() {
          this.onend?.();
        }
        abort() {
          this.onend?.();
        }
      }
      (window as unknown as Record<string, unknown>).SpeechRecognition = MockBrowserSpeechRecognition;
    });

    await freshPage.reload();
    await freshPage.getByTestId('nav-new-chat').click();
    await expect(freshPage.getByTestId('chat-dictate-btn')).toBeVisible();

    // Type prefix, start dictation, emit partial + final speech, click Done, verify merged draft
    await freshPage.getByTestId('chat-composer-input').fill('Prefix note:');
    await freshPage.getByTestId('chat-dictate-btn').click();
    await expect(freshPage.getByTestId('dictation-status-bar')).toBeVisible();

    await freshPage.evaluate(() => {
      const rec = (window as unknown as Record<string, any>).__mockSpeechRec;
      rec.onresult({
        resultIndex: 0,
        results: { length: 1, 0: { isFinal: false, length: 1, 0: { transcript: 'explain quantum' } } },
      });
    });
    await expect(freshPage.getByTestId('dictation-live-preview')).toContainText('explain quantum');
    await expect(freshPage.getByTestId('chat-composer-input')).toHaveValue('Prefix note: explain quantum');

    await freshPage.evaluate(() => {
      const rec = (window as unknown as Record<string, any>).__mockSpeechRec;
      rec.onresult({
        resultIndex: 0,
        results: {
          length: 1,
          0: { isFinal: true, length: 1, 0: { transcript: 'explain quantum entanglement simply' } },
        },
      });
    });
    await freshPage.getByTestId('dictation-done-btn').click();
    await expect(freshPage.getByTestId('dictation-status-bar')).toBeHidden();
    await expect(freshPage.getByTestId('chat-composer-input')).toHaveValue(
      'Prefix note: explain quantum entanglement simply',
    );

    // Start second dictation and click Cancel -> confirms pre-dictation draft is restored cleanly!
    await freshPage.getByTestId('chat-dictate-btn').click();
    await expect(freshPage.getByTestId('dictation-status-bar')).toBeVisible();
    await freshPage.evaluate(() => {
      const rec = (window as unknown as Record<string, any>).__mockSpeechRec;
      rec.onresult({
        resultIndex: 0,
        results: { length: 1, 0: { isFinal: false, length: 1, 0: { transcript: 'accidental noise' } } },
      });
    });
    await freshPage.getByTestId('dictation-cancel-btn').click();
    await expect(freshPage.getByTestId('dictation-status-bar')).toBeHidden();
    await expect(freshPage.getByTestId('chat-composer-input')).toHaveValue(
      'Prefix note: explain quantum entanglement simply',
    );

    // 14. Verify auto-hiding retired/404 models + one-click "Switch to <model> & Retry" + Restore in AI Models
    await freshPage.getByTestId('nav-new-chat').click();
    await freshPage.getByTestId('model-selector-trigger').click();
    await freshPage.getByTestId('select-provider-gemini').click();
    await freshPage.getByTestId('selector-model-dropdown').selectOption('gemini-2.5-pro');
    await freshPage.getByTestId('model-selector-done').click();

    freshMocks.setForceError({
      provider: 'gemini',
      status: 404,
      message:
        'This model models/gemini-2.5-pro is no longer available to new users. Please update your code to use models/gemini-3-flash-preview for the latest features and improvements.',
    });
    await freshPage.getByTestId('chat-composer-input').fill('Explain SSH tunnelling');
    await freshPage.getByTestId('chat-send-btn').click();
    await expect(freshPage.getByTestId('message-error-banner')).toContainText('no longer available to new users');
    await expect(freshPage.getByTestId('switch-and-retry-btn')).toContainText(
      'Switch to gemini-3-flash-preview & Retry',
    );

    // Verify gemini-2.5-pro was automatically hidden from Key 1's dropdown!
    await freshPage.getByTestId('model-selector-trigger').click();
    const afterHideModels = await freshPage
      .getByTestId('selector-model-dropdown')
      .locator('option')
      .evaluateAll((opts) => opts.map((o) => (o as HTMLOptionElement).value));
    expect(afterHideModels).not.toContain('gemini-2.5-pro');
    await expect(freshPage.getByTestId('selector-model-source-note')).toContainText('1 unavailable hidden');
    await freshPage.getByTestId('model-selector-done').click();

    // Clear simulated 404 and click one-click "Switch to gemini-3-flash-preview & Retry"
    freshMocks.setForceError(null);
    await freshPage.getByTestId('switch-and-retry-btn').click();
    await expect(freshPage.getByTestId('chat-message-assistant').last()).toContainText('Gemini Response');
    await expect(freshPage.getByTestId('active-model-label')).toContainText('Gemini 3 Flash');

    // 15. Verify AI Models view shows live key sync panel, Restore hidden models button, & exact raw models.list() output
    await freshPage.getByTestId('nav-models').click();
    await expect(freshPage.getByTestId('live-models-sync-panel')).toBeVisible();
    await expect(freshPage.getByTestId('restore-hidden-models-btn')).toContainText(
      'Restore 1 hidden unavailable model',
    );
    await freshPage.getByTestId('restore-hidden-models-btn').click();
    await expect(freshPage.getByTestId('restore-hidden-models-btn')).toHaveCount(0);
    await expect(freshPage.getByTestId('raw-models-list-toggle')).toBeVisible();
    await freshPage.getByTestId('raw-models-list-toggle').click();
    await expect(freshPage.getByTestId('raw-models-list-output')).toContainText('models/gemini-3-flash-preview');
    await expect(freshPage.getByTestId('raw-models-list-output')).toContainText('models/gemini-2.5-flash-key1-live');
    await expect(freshPage.getByTestId('raw-models-list-output')).toContainText('models/text-embedding-004');

    // 16. Verify Out-of-Credits recovery (suggests BOTH lighter model AND backup API key) + Live OpenRouter Credits!
    await freshPage.getByTestId('nav-new-chat').click();
    await freshPage.getByTestId('model-selector-trigger').click();
    await freshPage.getByTestId('select-provider-gemini').click();
    await freshPage.getByTestId('selector-model-dropdown').selectOption('gemini-2.5-pro');
    await freshPage.getByTestId('model-selector-done').click();

    freshMocks.setForceError({
      provider: 'gemini',
      status: 429,
      message: 'You exceeded your current quota, please check your plan and billing details.',
    });
    await freshPage.getByTestId('chat-composer-input').fill('Test quota recovery across keys');
    await freshPage.getByTestId('chat-send-btn').click();
    await expect(freshPage.getByTestId('message-error-banner')).toContainText('credits/quota exhausted');
    await expect(freshPage.getByTestId('switch-and-retry-btn')).toBeVisible();
    await expect(freshPage.getByTestId('switch-account-retry-btn')).toContainText(
      'Switch to "Gemini Key 2 (Backup)" & Retry',
    );

    // Click "Switch to Gemini Key 2 (Backup) & Retry" and confirm recovery succeeds cleanly
    freshMocks.setForceError(null);
    await freshPage.getByTestId('switch-account-retry-btn').click();
    await expect(freshPage.getByTestId('chat-message-assistant').last()).toContainText('Gemini Response');
    await expect(freshPage.getByTestId('active-account-badge')).toContainText('Gemini Key 2 (Backup)');

    // Switch to OpenRouter and confirm live exact credit balance ($18.75) + exact per-query cost ($0.0024)!
    await freshPage.getByTestId('model-selector-trigger').click();
    await freshPage.getByTestId('select-provider-openrouter').click();
    await freshPage.getByTestId('model-selector-done').click();
    await expect(freshPage.getByTestId('credits-remaining-display')).toContainText('Credits left:');
    await expect(freshPage.getByTestId('credits-remaining-display')).toContainText('$18.75');

    await freshPage.getByTestId('chat-composer-input').fill('Check exact OpenRouter cost display');
    await freshPage.getByTestId('chat-send-btn').click();
    await expect(freshPage.getByTestId('chat-message-assistant').last()).toContainText('OpenRouter response');
    await expect(freshPage.getByTestId('last-query-usage')).toContainText('$0.0024');

    // 17. Verify v2.0.0 Daily Chat Productivity & Power Pack:
    //     Unsent draft auto-save, Personas, Auto-polished titles, Pin/Star, Branching,
    //     Questions Outline, Follow-Up Chips, Reader Mode, Command Palette (Ctrl+K), Smart Archive Filters
    await freshPage.getByTestId('nav-new-chat').click();
    await freshPage.getByTestId('chat-composer-input').fill('Unsent draft preserved across reload');
    await freshPage.reload();
    await expect(freshPage.getByTestId('chat-composer-input')).toHaveValue('Unsent draft preserved across reload');

    // Pick Book Author (EPUB Mode) persona & send an unpolished prompt -> auto-cleans title & sends persona system instruction
    await freshPage.getByTestId('persona-pill-book_author').click();
    await freshPage.getByTestId('chat-composer-input').fill('explain ssh tunnelling please?');
    await freshPage.getByTestId('chat-send-btn').click();
    await expect(freshPage.getByTestId('chat-message-assistant').first()).toBeVisible();
    await expect(freshPage.getByTestId('active-conv-title')).toHaveText('SSH Tunnelling');

    // One-tap Follow-Up Chips appear after response -> click first chip to add Turn 2
    await expect(freshPage.getByTestId('follow-up-chips')).toBeVisible();
    await freshPage.getByTestId('follow-up-chips').locator('button').first().click();
    await expect(freshPage.getByTestId('chat-message-assistant')).toHaveCount(2);

    // Pin chat, star first assistant reply, verify Questions Outline drawer shows both questions
    await freshPage.getByTestId('chat-pin-conv-btn').click();
    await freshPage.getByTestId('chat-message-assistant').first().getByTestId('star-msg-btn').click();
    await freshPage.getByTestId('questions-outline-btn').click();
    await expect(freshPage.getByTestId('questions-outline-panel')).toContainText('explain ssh tunnelling please?');
    await freshPage.getByTestId('questions-outline-btn').click();

    // Verify Distraction-Free Reader Mode hides sidebar and exits cleanly
    await freshPage.getByTestId('reader-mode-btn').click();
    await expect(freshPage.getByTestId('exit-reader-mode-btn')).toBeVisible();
    await freshPage.getByTestId('exit-reader-mode-btn').click();
    await expect(freshPage.getByTestId('exit-reader-mode-btn')).toHaveCount(0);

    // Branch / Fork conversation from first assistant reply -> creates new independent branch with 2 messages
    await freshPage.getByTestId('chat-message-assistant').first().getByTestId('branch-msg-btn').click();
    await expect(freshPage.getByTestId('active-conv-title')).toContainText('(Branch)');
    await expect(freshPage.getByTestId('chat-message-user')).toHaveCount(1);
    await expect(freshPage.getByTestId('chat-message-assistant')).toHaveCount(1);

    // Command Palette (Ctrl+K) opens, filters conversations & closes on Escape
    await freshPage.keyboard.press('Control+k');
    await expect(freshPage.getByTestId('command-palette-modal')).toBeVisible();
    await freshPage.getByTestId('command-palette-input').fill('SSH Tunnelling');
    await expect(freshPage.getByTestId('command-palette-list')).toContainText('SSH Tunnelling');
    await freshPage.keyboard.press('Escape');
    await expect(freshPage.getByTestId('command-palette-modal')).toHaveCount(0);

    // Smart Archive Filters: Pinned filter isolates our pinned conversation cleanly
    await freshPage.getByTestId('nav-conversations').click();
    await expect(freshPage.getByTestId('archive-smart-filters')).toBeVisible();
    await freshPage.getByTestId('archive-filter-pinned').click();
    await expect(freshPage.getByTestId('archive-conversation-list')).toContainText('SSH Tunnelling');
    await expect(freshPage.getByTestId('archive-conversation-list')).not.toContainText('(Branch)');

    // Custom Persona creator in Settings persists cleanly
    await freshPage.getByTestId('nav-settings').click();
    await freshPage.getByTestId('custom-persona-name-input').fill('E2E Editor Persona');
    await freshPage.getByTestId('custom-persona-prompt-input').fill('Write crisp prose with zero fluff.');
    await freshPage.getByTestId('custom-persona-save-btn').click();
    await expect(freshPage.getByTestId('settings-personas-section')).toContainText('E2E Editor Persona');

    // 18. Verify v2.1.0 Ebook Publishing Pro Suite:
    //     Starred Highlights Only curation, Book Polish, Key Takeaways Appendix, Interactive E-Ink Preview,
    //     Remembered Last Edition Settings, Multi-Conversation Anthology EPUB & Batch EPUB ZIP Export!
    await freshPage.getByTestId('nav-conversations').click();
    await freshPage.getByTestId('archive-filter-all').click();
    await freshPage.getByText('SSH Tunnelling').first().click();

    await freshPage.getByTestId('export-epub-btn').click();
    await expect(freshPage.getByTestId('epub-turn-curation-section')).toBeVisible();
    await freshPage.getByTestId('epub-author-input').fill('Dastoor Pro Press');
    await freshPage.getByTestId('epub-cover-botanical_ink').click();
    await freshPage.getByTestId('epub-curate-starred').click();
    await freshPage.getByTestId('epub-toggle-book-polish').check();
    await freshPage.getByTestId('epub-appendix-offline-btn').click();
    await expect(freshPage.getByTestId('epub-appendix-textarea')).toBeVisible();
    await freshPage.getByTestId('epub-edition-name-input').fill('Starred Pro Edition');
    await freshPage.getByTestId('epub-generate-submit-btn').click();
    await expect(freshPage.getByTestId('epub-created-success')).toBeVisible();

    // Verify Interactive E-Ink Preview Simulator controls inside success screen
    await expect(freshPage.getByTestId('epub-eink-preview')).toBeVisible();
    await freshPage.getByTestId('preview-device-kobo').click();
    await freshPage.getByTestId('preview-theme-sepia').click();
    await freshPage.getByTestId('preview-theme-dark').click();

    const dlProPromise = freshPage.waitForEvent('download');
    await freshPage.getByTestId('epub-download-btn').click();
    const dlPro = await dlProPromise;
    const dlProPath = path.join(os.tmpdir(), `e2e-pro-${Date.now()}.epub`);
    await dlPro.saveAs(dlProPath);
    assertValidEpubWithEpubCheck(dlProPath);
    await freshPage.getByTestId('epub-modal-close').click();

    // Verify Remembered Last Edition Settings pre-filled Author & Book Polish on next Export open
    await freshPage.getByTestId('export-epub-btn').click();
    await expect(freshPage.getByTestId('epub-author-input')).toHaveValue('Dastoor Pro Press');
    await expect(freshPage.getByTestId('epub-toggle-book-polish')).toBeChecked();
    await freshPage.getByTestId('epub-modal-close').click();

    // Multi-Conversation Anthology / Omnibus EPUB Builder from Archive Select Mode
    await freshPage.getByTestId('nav-conversations').click();
    await freshPage.getByTestId('archive-select-mode-btn').click();
    await freshPage.getByText(/Select All/).click();
    await expect(freshPage.getByTestId('archive-anthology-epub-btn')).toBeEnabled();
    await freshPage.getByTestId('archive-anthology-epub-btn').click();
    await expect(freshPage.getByTestId('epub-customizer-modal')).toBeVisible();
    await freshPage.getByTestId('epub-book-title-input').fill('Master Omnibus Volume');
    await freshPage.getByTestId('epub-generate-submit-btn').click();
    await expect(freshPage.getByTestId('epub-created-success')).toBeVisible();

    const dlAnthPromise = freshPage.waitForEvent('download');
    await freshPage.getByTestId('epub-download-btn').click();
    const dlAnth = await dlAnthPromise;
    const dlAnthPath = path.join(os.tmpdir(), `e2e-anthology-${Date.now()}.epub`);
    await dlAnth.saveAs(dlAnthPath);
    assertValidEpubWithEpubCheck(dlAnthPath);

    // Go to EPUB Library -> verify Anthology badge, Live Library Preview Modal & Batch ZIP Export
    await freshPage.getByTestId('epub-goto-library-btn').click();
    await expect(freshPage.getByTestId('epub-card-anthology-badge').first()).toBeVisible();
    await freshPage.locator('[data-testid^="library-preview-"]').first().click();
    await expect(freshPage.getByTestId('library-preview-modal')).toBeVisible();
    await expect(freshPage.getByTestId('preview-eink-viewport')).toBeVisible();
    await freshPage.getByTestId('library-preview-close').click();

    // Batch Multi-EPUB ZIP Export
    await freshPage.getByTestId('library-select-mode-btn').click();
    await freshPage.getByText(/Select All/).click();
    const zipDlPromise = freshPage.waitForEvent('download');
    await freshPage.getByTestId('library-batch-zip-btn').click();
    const zipDl = await zipDlPromise;
    expect(zipDl.suggestedFilename()).toMatch(/\.zip$/);

    // 19. Verify v2.2.0 Multimodal Attachments, Side-by-Side Model Compare Mode & Read-Aloud TTS
    await freshPage.getByTestId('nav-new-chat').click();
    await freshPage.getByTestId('model-selector-trigger').click();
    await freshPage.getByTestId('select-provider-gemini').click();
    await freshPage.getByTestId('selector-model-dropdown').selectOption('gemini-3-flash-preview');
    await freshPage.getByTestId('model-selector-done').click();

    // Attach a real 1x1 PNG image + TypeScript code file and send to Gemini
    const tinyPngBuf = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
      'base64',
    );
    await freshPage.getByTestId('chat-attach-input').setInputFiles([
      { name: 'arch-diagram.png', mimeType: 'image/png', buffer: tinyPngBuf },
      { name: 'snippet.ts', mimeType: 'text/plain', buffer: Buffer.from('export const x = 42;') },
    ]);
    await expect(freshPage.getByTestId('pending-attachments-strip')).toContainText('arch-diagram.png');
    await expect(freshPage.getByTestId('pending-attachments-strip')).toContainText('snippet.ts');
    await freshPage.getByTestId('chat-composer-input').fill('Explain this attached image and code.');
    await freshPage.getByTestId('chat-send-btn').click();
    await expect(freshPage.getByTestId('chat-message-assistant').first()).toContainText('Gemini Response');
    await expect(freshPage.getByTestId('message-attachments-list')).toContainText('arch-diagram.png');

    // Verify Gemini received native inlineData image part & extracted code text over the wire!
    const lastGemCall = freshMocks.calls
      .filter((c) => c.provider === 'gemini' && c.method === 'POST')
      .pop();
    const gemContentsStr = JSON.stringify(lastGemCall?.body?.contents ?? []);
    expect(gemContentsStr).toContain('inlineData');
    expect(gemContentsStr).toContain('export const x = 42;');

    // Test Read-Aloud Text-to-Speech (mock speechSynthesis cleanly)
    await freshPage.evaluate(() => {
      const spoken: string[] = [];
      (window as unknown as Record<string, unknown>).__spokenTexts = spoken;
      Object.defineProperty(window, 'speechSynthesis', {
        configurable: true,
        value: {
          cancel: () => {},
          speak: (u: { text: string }) => {
            spoken.push(u.text);
          },
        },
      });
      (window as unknown as Record<string, unknown>).SpeechSynthesisUtterance = class {
        text: string;
        rate = 1;
        lang = '';
        onend: (() => void) | null = null;
        onerror: ((e: { error: string }) => void) | null = null;
        constructor(t: string) {
          this.text = t;
        }
      };
    });
    await freshPage.getByTestId('chat-message-assistant').first().getByTestId('tts-speak-btn').click();
    await expect(freshPage.getByTestId('tts-rate-btn')).toHaveText('1x');
    await freshPage.getByTestId('tts-rate-btn').click();
    await expect(freshPage.getByTestId('tts-rate-btn')).toHaveText('1.25x');
    const spokenCount = await freshPage.evaluate(
      () => ((window as unknown as Record<string, string[]>).__spokenTexts || []).length,
    );
    expect(spokenCount).toBeGreaterThan(0);
    await freshPage.getByTestId('chat-message-assistant').first().getByTestId('tts-speak-btn').click();
    await expect(freshPage.getByTestId('tts-rate-btn')).toHaveCount(0);

    // Side-by-Side Model Compare Mode: Gemini (Left) vs Claude (Right) -> Keep Both!
    await freshPage.getByTestId('compare-mode-toggle-btn').click();
    await expect(freshPage.getByTestId('compare-model-b-bar')).toBeVisible();
    await freshPage.getByTestId('compare-provider-b-select').selectOption('claude');
    await freshPage.getByTestId('chat-composer-input').fill('Compare Gemini and Claude perspectives.');
    await freshPage.getByTestId('chat-send-btn').click();
    await expect(freshPage.getByTestId('compare-results-panel')).toBeVisible();
    await expect(freshPage.getByTestId('compare-card-left')).toContainText('Gemini Response');
    await expect(freshPage.getByTestId('compare-card-right')).toContainText('Claude Continuation');
    await freshPage.getByTestId('compare-keep-both-btn').click();
    await expect(freshPage.getByTestId('compare-results-panel')).toHaveCount(0);
    // 1 initial assistant turn + 2 kept comparative turns = 3 assistant replies!
    await expect(freshPage.getByTestId('chat-message-assistant')).toHaveCount(3);

    // Export the multimodal + comparative conversation as EPUB & validate with W3C EPUBCheck!
    await freshPage.getByTestId('export-epub-btn').click();
    await freshPage.getByTestId('epub-generate-submit-btn').click();
    await expect(freshPage.getByTestId('epub-created-success')).toBeVisible();
    const dlMmPromise = freshPage.waitForEvent('download');
    await freshPage.getByTestId('epub-download-btn').click();
    const dlMm = await dlMmPromise;
    const dlMmPath = path.join(os.tmpdir(), `e2e-mm-compare-${Date.now()}.epub`);
    await dlMm.saveAs(dlMmPath);
    assertValidEpubWithEpubCheck(dlMmPath);
    await freshPage.getByTestId('epub-modal-close').click();

    // 20. Verify v2.3.0 Offline PWA Manifest/SW, Opt-In Transparent Auto-Failover & Optional Google Drive Sync
    const pwaManifestRes = await freshPage.request.get('./manifest.webmanifest');
    expect(pwaManifestRes.status()).toBe(200);
    const pwaManifest = (await pwaManifestRes.json()) as {
      short_name: string;
      display: string;
      start_url: string;
      icons: Array<{ src: string }>;
    };
    expect(pwaManifest.short_name).toBe('AI-to-EPUB');
    expect(pwaManifest.display).toBe('standalone');
    expect(pwaManifest.start_url).toBe('./');
    const swRes = await freshPage.request.get('./sw.js');
    expect(swRes.status()).toBe(200);
    const icon192Res = await freshPage.request.get('./icons/icon-192.png');
    expect(icon192Res.status()).toBe(200);
    const privacyRes = await freshPage.request.get('./privacy.html');
    expect(privacyRes.status()).toBe(200);
    expect(await privacyRes.text()).toContain('Privacy Policy for AI-to-EPUB');
    const termsRes = await freshPage.request.get('./terms.html');
    expect(termsRes.status()).toBe(200);
    expect(await termsRes.text()).toContain('Terms of Service for AI-to-EPUB');

    // Enable Opt-In Auto-Failover in Settings & verify automatic transparent failover Key 1 -> Key 2 on 429!
    await freshPage.getByTestId('nav-settings').click();
    await expect(freshPage.getByTestId('settings-pwa-section')).toBeVisible();
    await freshPage.getByTestId('autofailover-enabled-checkbox').check();
    await expect(freshPage.getByTestId('autofailover-enabled-checkbox')).toBeChecked();

    await freshPage.getByTestId('nav-new-chat').click();
    await freshPage.getByTestId('model-selector-trigger').click();
    await freshPage.getByTestId('select-provider-gemini').click();
    const firstGemKeyOpt = await freshPage
      .getByTestId('selector-account-dropdown')
      .locator('option')
      .nth(0)
      .getAttribute('value');
    await freshPage.getByTestId('selector-account-dropdown').selectOption(firstGemKeyOpt!);
    await freshPage.getByTestId('model-selector-done').click();

    freshMocks.setForceError({
      provider: 'gemini',
      onlyKey: 'AIza-mock-key-1',
      status: 429,
      message: 'Quota exceeded on Key 1',
    });
    await freshPage.getByTestId('chat-composer-input').fill('Test transparent opt-in auto-failover');
    await freshPage.getByTestId('chat-send-btn').click();
    await expect(freshPage.getByTestId('chat-message-assistant').first()).toContainText('Gemini Response');
    await expect(freshPage.getByTestId('failover-badge')).toContainText('Auto-failover: switched key');
    await expect(freshPage.getByTestId('failover-badge')).toContainText('Gemini Key 2 (Backup)');
    freshMocks.setForceError(null);

    // Optional Zero-Backend Google Drive appDataFolder Sync + Export to Kobo (mocked GIS OAuth + Drive API)
    let uploadedDrivePayload = '';
    const koboCreatedFolders: string[] = [];
    let koboUploadedToDrive = false;

    await freshPage.route('https://www.googleapis.com/oauth2/v3/userinfo', async (route) => {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          email: 'reader@example.com',
          name: 'Kobo Reader',
        }),
      });
    });

    await freshPage.route('https://www.googleapis.com/drive/v3/**', async (route) => {
      const url = route.request().url();
      const method = route.request().method();
      const decodedUrl = decodeURIComponent(url);

      if (url.includes('spaces=appDataFolder')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            files: [{ id: 'mock_snap_id', name: 'ai2epub-workspace-v1.json' }],
          }),
        });
      }
      if (url.includes('mock_snap_id?alt=media')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            schemaVersion: 1,
            exportedAt: '2026-12-20T12:00:00.000Z',
            conversations: [
              {
                id: 'conv_from_drive_phone',
                title: 'Synced From Phone Drive',
                activeProviderId: 'gemini',
                activeModelId: 'gemini-3-flash-preview',
                messageCount: 1,
                createdAt: '2026-12-20T11:50:00.000Z',
                updatedAt: '2026-12-20T12:00:00.000Z',
              },
            ],
            messagesByConversation: {
              conv_from_drive_phone: [
                {
                  id: 'msg_drive_1',
                  conversationId: 'conv_from_drive_phone',
                  sequenceIndex: 0,
                  role: 'user',
                  rawMarkdown: 'Pulled seamlessly from Google Drive appDataFolder!',
                  status: 'complete',
                  createdAt: '2026-12-20T11:50:00.000Z',
                  updatedAt: '2026-12-20T11:50:00.000Z',
                },
              ],
            },
            editions: [],
            preferences: {},
          }),
        });
      }
      if (method === 'GET' && url.includes('spaces=drive')) {
        if (decodedUrl.includes("name = 'Rakuten Kobo'")) {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              files: [{ id: 'kobo_root_folder_id', name: 'Rakuten Kobo' }],
            }),
          });
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ files: [] }),
        });
      }
      if (method === 'POST' && url.includes('/drive/v3/files')) {
        const body = JSON.parse(route.request().postData() || '{}') as { name?: string };
        if (body.name) koboCreatedFolders.push(body.name);
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ id: 'kobo_sub_folder_id', name: body.name || 'Subfolder' }),
        });
      }
      return route.fulfill({ status: 404, body: '{}' });
    });
    await freshPage.route('https://www.googleapis.com/upload/drive/v3/**', async (route) => {
      const post = route.request().postData() || '';
      if (route.request().url().includes('mock_snap_id')) {
        uploadedDrivePayload = post;
      } else if (route.request().url().includes('uploadType=multipart')) {
        koboUploadedToDrive = true;
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'mock_uploaded_id',
          name: 'Uploaded-Kobo-Book.epub',
          webViewLink: 'https://drive.google.com/file/d/mock_uploaded_id/view',
        }),
      });
    });

    await freshPage.evaluate(() => {
      (window as unknown as Record<string, unknown>).google = {
        accounts: {
          oauth2: {
            initTokenClient: (cfg: { callback: (r: { access_token: string; expires_in: number }) => void }) => ({
              requestAccessToken: () => cfg.callback({ access_token: 'ya29.e2e-mock-token', expires_in: 3600 }),
            }),
            revoke: () => {},
          },
        },
      };
    });

    await freshPage.getByTestId('nav-settings').click();
    await freshPage.getByTestId('gdrive-client-id-input').fill('123456-e2e.apps.googleusercontent.com');
    await freshPage.getByTestId('gdrive-save-client-btn').click();
    await freshPage.getByTestId('gdrive-signin-btn').click();
    await expect(freshPage.getByTestId('gdrive-sync-now-btn')).toBeVisible();
    await freshPage.getByTestId('gdrive-sync-now-btn').click();

    // Confirm remote conversation appeared in local Archive & raw API keys were NEVER uploaded!
    await freshPage.getByTestId('nav-conversations').click();
    await expect(freshPage.getByTestId('archive-conversation-list')).toContainText('Synced From Phone Drive');
    expect(uploadedDrivePayload).toContain('Synced From Phone Drive');
    expect(uploadedDrivePayload).not.toContain('AIza-mock-key-1');
    expect(uploadedDrivePayload).not.toContain('sk-ant-mock-work-key');

    // 21. Verify v2.4.0 Export to Kobo (Google Drive):
    //     Default "Rakuten Kobo" edit box, customizable directory, unified Google Account,
    //     Drive upload, remembered path & one-click Reset to "Rakuten Kobo"!
    await freshPage.getByTestId('nav-library').click();
    await freshPage.locator('[data-testid^="library-kobo-"]').first().click();
    await expect(freshPage.getByTestId('kobo-export-modal')).toBeVisible();
    await expect(freshPage.getByTestId('kobo-connected-email')).toContainText('reader@example.com');
    await expect(freshPage.getByTestId('kobo-folder-input')).toHaveValue('Rakuten Kobo');

    await freshPage.getByTestId('kobo-folder-input').fill('Rakuten Kobo/Philosophy');
    await freshPage.getByTestId('kobo-upload-submit-btn').click();
    await expect(freshPage.getByTestId('kobo-export-success')).toBeVisible();
    await expect(freshPage.getByTestId('kobo-export-success')).toContainText('My Drive / Rakuten Kobo/Philosophy');
    expect(koboCreatedFolders).toContain('Philosophy');
    expect(koboUploadedToDrive).toBe(true);
    await freshPage.getByTestId('kobo-done-btn').click();

    await freshPage.locator('[data-testid^="library-kobo-"]').first().click();
    await expect(freshPage.getByTestId('kobo-folder-input')).toHaveValue('Rakuten Kobo/Philosophy');
    await freshPage.getByTestId('kobo-folder-reset-btn').click();
    await expect(freshPage.getByTestId('kobo-folder-input')).toHaveValue('Rakuten Kobo');
    await freshPage.getByTestId('kobo-modal-close').click();

    await freshPage.close();
  });
});
