import { expect, test, type Page, type Route } from '@playwright/test';

const API = 'http://127.0.0.1:3001';

type Handler = (route: Route) => Promise<void> | void;

const accountProfile = {
  user: {
    id: 'user-1',
    email: 'operator@example.test',
    displayName: 'Operator',
    createdAt: '2026-12-01T00:00:00.000Z',
  },
  workspaces: [
    { id: 'ws-1', slug: 'alpha', name: 'Alpha', host: 'alpha.ostia.test', role: 'owner' },
  ],
  beta: { plan: 'free-beta', admitted: true, retentionDays: 30, exportTtlSeconds: 86400 },
};

const settings = {
  dataDir: '/tmp/ostia',
  quotaWindow: {
    startedAt: '2026-12-01T00:00:00.000Z',
    resetsAt: '2027-01-01T00:00:00.000Z',
  },
  quotas: {},
  quotaCacheTtlMs: 60_000,
  apiUrl: null,
  proxyStatusUrl: 'http://127.0.0.1:3002/status',
  credentials: {
    path: '/tmp/ostia/credentials.json',
    present: false,
    accounts: [],
    fields: [],
  },
};

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({
    status,
    contentType: 'application/json',
    headers: { 'access-control-allow-origin': '*' },
    body: JSON.stringify(body),
  });
}

/**
 * Answers every API call the page makes. A handler keyed by pathname wins;
 * the rest get an honest empty answer, so a screen can render its empty state.
 */
async function mockApi(page: Page, handlers: Record<string, Handler> = {}) {
  const defaults: Record<string, unknown> = {
    '/providers': [],
    '/quotas': [],
    '/decisions': [],
    '/pin': { provider: null },
    '/routing-readiness': [],
    '/diagnostics': { current: [], history: [] },
    '/settings': settings,
    '/adapter-surfaces': [],
    '/credential-verifications': [],
    '/account': accountProfile,
  };
  await page.route(API + '/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    const handler = handlers[pathname];
    if (handler) return handler(route);
    if (pathname in defaults) return json(route, defaults[pathname]);
    return json(route, { message: 'not mocked: ' + pathname }, 404);
  });
}

const cloudflare = {
  name: 'cloudflare',
  capabilities: [
    'notifications',
    'network',
    'database',
    'storage',
    'cache',
    'queue',
    'compute',
    'monitoring',
    'ai',
    'search',
  ],
  configured: false,
  state: 'config-only',
  detail: 'Configuration only: no live adapter registered',
};

test('the free beta card and the account data settings render', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 3, name: /Free beta/ })).toBeVisible();
  await expect(page.getByText('Invite only', { exact: true })).toBeVisible();
  await expect(page.getByText('Fair-use limits', { exact: true })).toBeVisible();

  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Account data' })).toBeVisible();
  await expect(page.getByText('operator@example.test', { exact: true })).toBeVisible();
  await expect(page.getByText('30 days', { exact: false })).toBeVisible();
});

test('the shell renders identity, navigation and the overview', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Ostia' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Inventory' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'System status' })).toBeVisible();
});

test('navigation opens a group and follows its link', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Connections' }).click();
  await page.getByRole('link', { name: 'Providers' }).click();
  await expect(page).toHaveURL(/\/connections\/providers$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Providers' })).toBeVisible();
});

test('the directory shows its loading state, then the empty state', async ({ page }) => {
  await mockApi(page, {
    '/providers': async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await json(route, []);
    },
  });
  await page.goto('/connections/providers');
  await expect(page.locator('[aria-busy="true"]')).toBeVisible();
  await expect(page.getByText('No matching providers')).toBeVisible();
  await expect(page.getByText('0 of 0 providers')).toBeVisible();
});

test('the directory shows the API error with a retry', async ({ page }) => {
  await mockApi(page, {
    '/providers': (route) => json(route, { statusCode: 500, message: 'Database unavailable' }, 500),
  });
  await page.goto('/connections/providers');
  const alert = page.locator('[data-slot="alert"]');
  await expect(alert).toContainText('Could not load control data');
  await expect(alert).toContainText('Database unavailable');
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
});

test('one failed source leaves the rest of the overview usable', async ({ page }) => {
  await mockApi(page, {
    '/providers': (route) =>
      json(route, [{ ...cloudflare, configured: true, state: 'configured' }]),
    '/quotas': (route) =>
      json(route, { statusCode: 503, message: 'Quota collector unavailable' }, 503),
  });
  await page.goto('/');
  await expect(page.getByText('API error')).toBeVisible();
  const status = page.getByRole('region', { name: 'System status' });
  // The Provider directory loaded: one Provider, every one configured...
  await expect(status.getByText('1/1', { exact: true })).toBeVisible();
  // ...while the quota source failed on its own and says so.
  await expect(status.getByText('Unavailable', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Services' })).toBeVisible();
});

test('a deep link keeps the provider, tab and query', async ({ page }) => {
  await mockApi(page, {
    '/providers': (route) => json(route, [cloudflare]),
  });
  await page.goto('/connections/providers/cloudflare?tab=services');
  await expect(page.getByRole('heading', { level: 1, name: 'Cloudflare' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Services' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page).toHaveURL(/\/connections\/providers\/cloudflare\?tab=services$/);
});

test('a legacy deep link forwards with its query intact', async ({ page }) => {
  await mockApi(page);
  await page.goto('/providers?provider=cloudflare');
  await expect(page).toHaveURL(/\/connections\/providers\?provider=cloudflare$/);
});

test('an unknown provider is a 404, not an empty screen', async ({ page }) => {
  await mockApi(page);
  await page.goto('/connections/providers/not-a-provider');
  await expect(page.getByRole('heading', { name: '404' })).toBeVisible();
});
