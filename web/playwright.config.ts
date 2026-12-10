import { defineConfig } from '@playwright/test'

// The one Node global this file reads. Declared here so the project needs no @types/node.
declare const process: { env: Record<string, string | undefined> }

// End-to-end tests run against `vite preview` of a fresh production build, which sends the same
// Content Security Policy as CloudFront (see vite.config.ts). Two engines at two sizes, because the
// game must work on Safari phones as well as desktop Chrome.
//
// The API runs too, from api/ with the in-memory repository, and the preview server proxies /v1 to
// it, the same origin layout CloudFront gives production. Every session gets seed 19, the idle-drift
// golden replay's seed, so a test can finish a real run by doing nothing for about 24 seconds and
// the server verifies it by replay like any other.
const PORT = 4174
const API_PORT = 8788

const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }
const desktop = { viewport: { width: 1440, height: 900 } }

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 4,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 30_000,
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: `uv run --locked --directory ../api uvicorn --factory kessler_api.app:create_app --host 127.0.0.1 --port ${API_PORT} --no-access-log`,
      url: `http://127.0.0.1:${API_PORT}/v1/leaderboard`,
      env: { KESSLER_REPOSITORY: 'memory', KESSLER_DEV_FIXED_SEED: '19' },
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `npm run -s build && npx vite preview --port ${PORT} --strictPort`,
      url: `http://localhost:${PORT}`,
      env: { KESSLER_API_URL: `http://127.0.0.1:${API_PORT}` },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
  projects: [
    { name: 'chromium-desktop', use: { browserName: 'chromium', ...desktop } },
    { name: 'chromium-phone', use: { browserName: 'chromium', ...phone } },
    { name: 'webkit-desktop', use: { browserName: 'webkit', ...desktop } },
    { name: 'webkit-phone', use: { browserName: 'webkit', ...phone } },
  ],
})
