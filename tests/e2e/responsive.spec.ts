import { test, expect } from '@playwright/test';

test.describe('Responsive Mobile Layout & Touch Navigation', () => {
  test('renders mobile bottom navigation, slide-over drawer, and zero horizontal overflow on Pixel 7 viewport', async ({
    page,
  }) => {
    await page.goto('./');

    // Mobile header & bottom tabs visible
    await expect(page.getByTestId('mobile-menu-btn')).toBeVisible();
    await expect(page.getByTestId('mobile-tab-chat')).toBeVisible();
    await expect(page.getByTestId('mobile-tab-library')).toBeVisible();
    await expect(page.getByTestId('mobile-tab-accounts')).toBeVisible();

    // Open mobile drawer, verify version, and close drawer cleanly
    await page.getByTestId('mobile-menu-btn').click();
    await expect(page.getByTestId('sidebar-version').last()).toBeVisible();
    await page.getByRole('button', { name: 'Close navigation menu' }).last().click();

    // Navigate via mobile bottom tabs
    await page.getByTestId('mobile-tab-accounts').click();
    await expect(page.getByTestId('account-form')).toBeVisible();

    await page.getByTestId('mobile-tab-library').click();
    await expect(page.getByRole('heading', { name: 'EPUB Library' })).toBeVisible();

    await page.getByTestId('mobile-tab-settings').click();
    await expect(page.getByTestId('about-display-version')).toContainText('AI-to-EPUB v');

    // Confirm no unintended horizontal page scroll overflow on mobile
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(2);
  });
});
