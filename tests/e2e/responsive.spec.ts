import { test, expect } from '@playwright/test';

test.describe('Responsive Mobile Layout, Dynamic Phone Typography & UI Font Size Setting', () => {
  test('renders mobile bottom navigation, scales font dynamically with phone size, persists user UI font scale, and avoids horizontal overflow', async ({
    page,
  }) => {
    await page.goto('./');

    // Mobile header & bottom tabs visible
    await expect(page.getByTestId('mobile-menu-btn')).toBeVisible();
    await expect(page.getByTestId('mobile-tab-chat')).toBeVisible();
    await expect(page.getByTestId('mobile-tab-library')).toBeVisible();
    await expect(page.getByTestId('mobile-tab-accounts')).toBeVisible();

    // 1. Verify dynamic phone-size root typography scales cleanly with screen width
    await page.setViewportSize({ width: 360, height: 780 });
    const smallPhoneRootPx = await page.evaluate(() =>
      parseFloat(getComputedStyle(document.documentElement).fontSize),
    );
    await page.setViewportSize({ width: 430, height: 932 });
    const largePhoneRootPx = await page.evaluate(() =>
      parseFloat(getComputedStyle(document.documentElement).fontSize),
    );
    expect(smallPhoneRootPx).toBeGreaterThanOrEqual(16.5);
    expect(largePhoneRootPx).toBeGreaterThan(smallPhoneRootPx);

    // 2. Open mobile drawer, verify version & quick A+ font zoom control
    await page.getByTestId('mobile-menu-btn').click();
    await expect(page.getByTestId('sidebar-version').last()).toBeVisible();
    await page.getByTestId('quick-font-increase').last().click();
    const afterQuickIncreasePx = await page.evaluate(() =>
      parseFloat(getComputedStyle(document.documentElement).fontSize),
    );
    expect(afterQuickIncreasePx).toBeGreaterThan(largePhoneRootPx + 1);
    await page.getByRole('button', { name: 'Close navigation menu' }).last().click();

    // 3. Navigate via mobile bottom tabs
    await page.getByTestId('mobile-tab-accounts').click();
    await expect(page.getByTestId('account-form')).toBeVisible();

    await page.getByTestId('mobile-tab-library').click();
    await expect(page.getByRole('heading', { name: 'EPUB Library' })).toBeVisible();

    // 4. Verify Settings Display & App Text Size presets + persistence across reload
    await page.getByTestId('mobile-tab-settings').click();
    await expect(page.getByTestId('about-display-version')).toContainText('AI-to-EPUB v');
    await expect(page.getByTestId('settings-font-section')).toBeVisible();

    await page.getByTestId('ui-font-preset-xl').click();
    await expect(page.getByTestId('ui-font-scale-value')).toHaveText('130%');
    const xlPx = await page.evaluate(() =>
      parseFloat(getComputedStyle(document.documentElement).fontSize),
    );
    expect(xlPx).toBeGreaterThan(largePhoneRootPx * 1.25);

    // Reload page and confirm 130% UI font scale persisted in IndexedDB
    await page.reload();
    await page.getByTestId('mobile-tab-settings').click();
    await expect(page.getByTestId('ui-font-scale-value')).toHaveText('130%');
    const reloadedXlPx = await page.evaluate(() =>
      parseFloat(getComputedStyle(document.documentElement).fontSize),
    );
    expect(Math.abs(reloadedXlPx - xlPx)).toBeLessThan(0.5);

    // Confirm no unintended horizontal page scroll overflow even at XL (130%) font scale
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(2);
  });
});
