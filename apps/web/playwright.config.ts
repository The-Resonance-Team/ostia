import { defineConfig, devices } from '@playwright/test';

const PORT = 3100;
const BASE_URL = 'http://127.0.0.1:' + PORT;

/**
 * Wave 2.2 runs the shell smoke and shell contract specs.
 *
 * The ported feature specs (overview, quotas, analytics, connections,
 * access-keys, oracle-cloud) stay in e2e/ but are parked: their screens are
 * wired in Waves 2-5. Add each one to testMatch when its screen lands.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: ['smoke.spec.ts', 'shell.spec.ts'],
  timeout: 60_000,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'bunx next dev -p ' + PORT,
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
