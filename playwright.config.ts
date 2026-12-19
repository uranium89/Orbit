import { defineConfig, devices } from '@playwright/test';

/**
 * Browser tests run against a real Orbit stack (Docker Compose by default):
 * the web app, API and deterministic fake agent. Start it with
 * `docker compose up --build -d`, then `npm run test:ui` / `npm run test:a11y`.
 * No webServer is configured on purpose: the tests must exercise the same
 * nginx-proxied origin a person uses.
 */
const baseURL = process.env.ORBIT_BASE_URL ?? 'http://127.0.0.1:8080';

export default defineConfig({
  testDir: './tests/ui',
  timeout: 180_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    { name: 'chromium-desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'chromium-mobile', use: { ...devices['Pixel 7'] } },
  ],
});
