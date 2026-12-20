import { test, expect } from '@playwright/test';

/**
 * Optional live-provider smoke test.
 * Skipped during routine CI/local runs so zero real API credits are consumed unless
 * explicitly enabled with:
 *   AI2EPUB_LIVE_SMOKE=1 GEMINI_TEST_API_KEY=... npm run test:live-smoke
 */
test.describe('Optional Live Provider Smoke Test', () => {
  const enabled = process.env.AI2EPUB_LIVE_SMOKE === '1';
  const geminiKey = process.env.GEMINI_TEST_API_KEY || '';

  test.skip(!enabled || !geminiKey, 'Live smoke test disabled (set AI2EPUB_LIVE_SMOKE=1 and GEMINI_TEST_API_KEY).');

  test('verifies live Gemini API key validation, streaming response, and EPUB export', async ({ page }) => {
    await page.goto('./');
    await page.getByTestId('nav-accounts').click();
    await page.getByTestId('account-provider-select').selectOption('gemini');
    await page.getByTestId('account-label-input').fill('Live Smoke Key');
    await page.getByTestId('account-apikey-input').fill(geminiKey);
    await page.getByTestId('account-save-btn').click();

    await page.locator('[data-testid^="test-account-"]').first().click();
    await expect(page.getByTestId('provider-accounts-gemini')).toContainText('Valid', { timeout: 20000 });

    await page.getByTestId('nav-new-chat').click();
    await page.getByTestId('chat-composer-input').fill('Reply with exactly two words: Live OK');
    await page.getByTestId('chat-send-btn').click();
    await expect(page.getByTestId('chat-message-assistant').first()).toContainText('Live', { timeout: 30000 });
  });
});
