import { defineConfig, devices } from '@playwright/test';

const PORT = 3100;
const BASE_URL = 'http://127.0.0.1:' + PORT;
const API_PORT = 3001;
const API_URL = 'http://127.0.0.1:' + API_PORT;

/**
 * The test deployment's base domain. Browsers reach the apex and the two
 * tenant hosts through --host-resolver-rules; nothing is looked up in DNS.
 */
const BASE_DOMAIN = 'ostia.test';
const E2E_HOSTS = [BASE_DOMAIN, 'alice.' + BASE_DOMAIN, 'bob.' + BASE_DOMAIN] as const;
const hostResolverRules = E2E_HOSTS.map((host) => 'MAP ' + host + ' 127.0.0.1').join(', ');

/**
 * The auth spec needs PostgreSQL (the API fixture onboards two users into a
 * throwaway database). Without DATABASE_URL the shell specs still run, and
 * the API server is not started at all.
 */
const DATABASE_URL = process.env.DATABASE_URL;

/**
 * Wave 2.4 runs the shell specs plus, when a database is available, the
 * login/onboarding spec across the apex and two subdomains.
 *
 * The ported feature specs (overview, quotas, analytics, connections,
 * access-keys) stay in e2e/ but are parked: their screens are wired in
 * Waves 2-5. Add each one to testMatch when its screen lands. The Upstash
 * spec runs with the Wave 4 provider work.
 *
 * Oracle Cloud is temporarily disabled
 * (docs/architecture/module-boundaries.md): oracle-cloud.spec.ts stays in
 * e2e/ but is parked until the Provider is re-enabled, because its provider
 * routes are not served.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: [
    'smoke.spec.ts',
    'shell.spec.ts',
    'cloudflare-connection.spec.ts',
    'cloudflare-products.spec.ts',
    'upstash.spec.ts',
    'wave4-2-providers.spec.ts',
    'overview.spec.ts',
    'analytics.spec.ts',
    'quotas.spec.ts',
    'read-model-matrix.spec.ts',
    'neon.spec.ts',
    'supabase.spec.ts',
    'aws.spec.ts',
    'google-cloud.spec.ts',
    'vercel.spec.ts',
    'github.spec.ts',
    'a11y.spec.ts',
    'security-headers.spec.ts',
    ...(DATABASE_URL ? ['auth-hosts.spec.ts'] : []),
  ],
  timeout: 60_000,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  // The specs run against `next dev`, which compiles each route on first hit.
  // Unbounded local workers (one per core) make the first requests exceed the
  // 5s assertion timeout and fail analytics specs that pass alone; two workers
  // match CI. Override with PLAYWRIGHT_WORKERS.
  workers: Number(process.env.PLAYWRIGHT_WORKERS) || 2,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'node_modules/.bin/next dev -p ' + PORT,
      url: BASE_URL,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: { OSTIA_BASE_DOMAIN: BASE_DOMAIN },
    },
    ...(DATABASE_URL
      ? [
          {
            // The API fixture reads apps/api/tsconfig.json, so it runs from
            // its own workspace; it drops and rebuilds its database first.
            command: 'cd ../api && exec bun test/playwright/api-server.ts',
            url: API_URL + '/health',
            reuseExistingServer: false,
            timeout: 120_000,
            env: { DATABASE_URL, OSTIA_BASE_DOMAIN: BASE_DOMAIN },
          },
        ]
      : []),
  ],
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: { args: ['--host-resolver-rules=' + hostResolverRules] },
      },
    },
  ],
});
