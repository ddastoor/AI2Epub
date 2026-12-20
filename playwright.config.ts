import { defineConfig, devices } from '@playwright/test';

const BASE_PORT = Number(process.env.PLAYWRIGHT_PORT || 4178);
const SUBPATH = process.env.PLAYWRIGHT_SUBPATH || '/AI2Epub/';
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || `http://127.0.0.1:${BASE_PORT}${SUBPATH}`;

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 150000,
  expect: {
    timeout: 10000,
  },
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'playwright-report' }],
  ],
  use: {
    baseURL: BASE_URL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    headless: true,
    acceptDownloads: true,
  },
  projects: [
    {
      name: 'desktop-chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 900 } },
      testIgnore: /.*responsive\.spec\.ts/,
    },
    {
      name: 'mobile-chromium',
      use: { ...devices['Pixel 7'] },
      testMatch: /.*responsive\.spec\.ts/,
    },
  ],
  webServer: process.env.PLAYWRIGHT_BASE_URL
    ? undefined
    : {
        command: `node scripts/serve-subpath.mjs --port ${BASE_PORT} --subpath "${SUBPATH}"`,
        url: BASE_URL,
        reuseExistingServer: !process.env.CI,
        timeout: 30000,
      },
});
