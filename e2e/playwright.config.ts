// The browser tests: two people in real browsers against a running Writers Room.
//
//   docker compose up                 start the app (or ./writers-room on a test server)
//   pnpm test:browser                 run them against http://localhost:5173
//
// E2E_URL              another address, for example https://localhost
// E2E_OWNER_EMAIL      the account to begin with; the first one in .env unless told otherwise
// E2E_OWNER_PASSWORD
// E2E_MAIL             where Mailpit shows the emails of the app; http://localhost:8025 unless told otherwise
// E2E_BROWSER          the program to use instead of the browser that Playwright has downloaded
import { defineConfig, devices } from '@playwright/test';

const url = new URL(process.env.E2E_URL ?? 'http://localhost:5173');
// They make accounts and projects, so they have no business on a server that people use.
if (!/^(127\.0\.0\.1|localhost|.+\.localhost)$/.test(url.hostname)) throw new Error(`The browser tests only run against this computer, not ${url.hostname}.`);

export default defineConfig({
  testDir: 'tests',
  outputDir: 'results',
  // Most take less than ten seconds. But everybody has to be invited, and the server takes only so many
  // people a minute from one computer.
  timeout: 120_000,
  expect: { timeout: 10_000 },
  workers: 2,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // No second try: what only works sometimes does not work.
  retries: 0,
  reporter: process.env.CI ? [['github'], ['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1360, height: 860 },
    baseURL: url.origin,
    ignoreHTTPSErrors: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: { executablePath: process.env.E2E_BROWSER || undefined },
  },
  projects: [
    { name: 'people', testMatch: 'people.setup.ts' },
    { name: 'browser', testMatch: '*.spec.ts', dependencies: ['people'] },
  ],
});
