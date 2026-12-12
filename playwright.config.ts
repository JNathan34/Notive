import { defineConfig, devices } from '@playwright/test'
import { randomUUID } from 'node:crypto'

const baseURL = 'http://127.0.0.1:4173'
const service = 'http://127.0.0.1:4185'
// Only an ephemeral, loopback-only test administrator can use this key.
process.env.FOLIO_E2E_KEY ??= randomUUID()
export default defineConfig({
  testDir: './tests/e2e',
  forbidOnly: !!process.env.CI,
  timeout: 60000,
  expect: { timeout: 12000 },
  workers: 2,
  retries: 0,
  use: { baseURL, trace: 'retain-on-failure', screenshot: 'only-on-failure', serviceWorkers: 'allow' },
  webServer: [
    { command: 'node scripts/serve.mjs', url: baseURL, timeout: 30000, reuseExistingServer: false },
    {
      command: 'node tests/e2e/launch.ts',
      url: service + '/readyz',
      timeout: 30000,
      reuseExistingServer: false,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 8000 },
    },
  ],
  projects: [
    {
      name: 'desktop',
      testMatch: /(?:local|folder|accessibility|site)\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 920 } },
    },
    {
      name: 'webkit',
      testMatch: /local\.spec\.ts/,
      use: { ...devices['Desktop Safari'], viewport: { width: 1440, height: 920 } },
    },
    {
      name: 'phone',
      testMatch: /touch\.spec\.ts/,
      use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } },
    },
    {
      name: 'tablet',
      testMatch: /touch\.spec\.ts/,
      use: { ...devices['iPad Pro 11'], viewport: { width: 834, height: 1194 } },
    },
    {
      name: 'server',
      testMatch: /server\.spec\.ts/,
      use: {
        baseURL: service,
        trace: 'off',
        screenshot: 'off',
        viewport: { width: 1440, height: 920 },
      },
    },
  ],
})
