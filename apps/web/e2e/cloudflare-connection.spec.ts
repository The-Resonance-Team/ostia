import { expect, test, type Page, type Route } from '@playwright/test';
import type { CloudflareConnectionStatus, ControlSettings } from '@ostia/contracts';
import { settings as baseSettings, surfaces, verifications } from './services.fixtures';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,PUT,PATCH,OPTIONS',
  'access-control-allow-headers': '*',
};

const A = 'a'.repeat(32);
const B = 'b'.repeat(32);

function isApiRequest(request: import('@playwright/test').Request, pathname: string) {
  const url = new URL(request.url());
  return (
    url.pathname.endsWith(pathname) &&
    !url.searchParams.has('_rsc') &&
    request.resourceType() !== 'document'
  );
}

const json = (route: Route, body: unknown) => route.fulfill({ json: body, headers: CORS });

function connectionStatus(
  overrides: Partial<CloudflareConnectionStatus> = {},
): CloudflareConnectionStatus {
  return {
    configured: true,
    accountCount: 2,
    accounts: [
      { id: A, account: 'default', name: 'Main Cloud' },
      { id: B, account: 'personal', name: 'Shared Cloud' },
    ],
    tokens: [
      {
        id: 'fixture',
        accountCount: 2,
        accountIds: [A, B],
        primaryAccountId: A,
        discoveryFailed: false,
      },
    ],
    ...overrides,
  };
}

const providers = [
  {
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
    configured: true,
  },
];

type MockOptions = {
  connection?: CloudflareConnectionStatus;
  settings?: ControlSettings;
  surfaces?: typeof surfaces;
};

/** The read endpoints the Cloudflare workspace loads, with no real API behind them. */
async function mock(page: Page, options: MockOptions = {}) {
  const connection = options.connection ?? connectionStatus();
  const settings = options.settings ?? baseSettings;
  await page.route('**/providers*', (route) =>
    isApiRequest(route.request(), '/providers') ? json(route, providers) : route.continue(),
  );
  await page.route('**/quotas*', (route) =>
    isApiRequest(route.request(), '/quotas') ? json(route, []) : route.continue(),
  );
  await page.route('**/settings', (route) =>
    isApiRequest(route.request(), '/settings')
      ? json(route, {
          ...settings,
          credentials: { ...settings.credentials, cloudflare: connection },
        })
      : route.continue(),
  );
  await page.route('**/adapter-surfaces*', (route) =>
    isApiRequest(route.request(), '/adapter-surfaces')
      ? json(
          route,
          (options.surfaces ?? surfaces).filter(({ provider }) => provider === 'cloudflare'),
        )
      : route.continue(),
  );
  await page.route('**/credential-verifications*', (route) =>
    isApiRequest(route.request(), '/credential-verifications')
      ? json(
          route,
          verifications.filter(({ provider }) => provider === 'cloudflare'),
        )
      : route.continue(),
  );
  await page.route('**/settings/cloudflare-connection', (route) => {
    if (!isApiRequest(route.request(), '/settings/cloudflare-connection')) return route.continue();
    if (route.request().method() === 'OPTIONS')
      return route.fulfill({ status: 204, headers: CORS });
    return json(route, connection);
  });
}

test('accounts tab groups accounts by primary and linked Cloudflare Account ID', async ({
  page,
}) => {
  await mock(page);
  await page.goto('/connections/cloudflare');
  await expect(page.getByRole('tab', { name: 'Accounts' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const summary = page.getByRole('region', { name: 'Cloudflare connection' });
  await expect(summary).toContainText('2 accounts across 1 token');
  await expect(summary.getByText('Connected', { exact: true })).toBeVisible();
  const primary = page.getByRole('region', { name: 'Primary accounts' });
  await expect(primary.getByRole('link', { name: 'Main Cloud' })).toBeVisible();
  const linked = page.getByRole('region', { name: 'Linked accounts' });
  await expect(linked.getByRole('link', { name: 'Shared Cloud' })).toBeVisible();
  await page.getByLabel('Search provider accounts').fill('shared');
  await expect(page.getByRole('link', { name: 'Main Cloud' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Shared Cloud' })).toBeVisible();
});

test('API tokens tab changes the primary per token, adds a token and refreshes', async ({
  page,
}) => {
  let connection = connectionStatus();
  const changes: unknown[] = [];
  await mock(page, { connection });
  await page.unroute('**/settings/cloudflare-connection');
  await page.route('**/settings/cloudflare-connection', (route) => {
    const method = route.request().method();
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (method !== 'PUT' && method !== 'PATCH') return json(route, connection);
    const body = route.request().postDataJSON() as Record<string, unknown>;
    changes.push(body);
    if ('tokenId' in body) {
      connection = connectionStatus({
        tokens: connection.tokens.map((token) => ({
          ...token,
          primaryAccountId: body.accountId as string,
        })),
      });
    }
    if ('token' in body) {
      connection = connectionStatus({
        tokens: [
          ...connection.tokens,
          { id: 'second', accountCount: 2, accountIds: [A, B], discoveryFailed: false },
        ],
      });
    }
    return json(route, connection);
  });
  await page.goto('/connections/cloudflare');
  await page.getByRole('tab', { name: 'API tokens' }).click();
  const primary = page.getByRole('combobox', { name: 'Primary account for token 1' });
  await expect(primary).toHaveValue(A);
  await primary.selectOption(B);
  await expect.poll(() => changes).toContainEqual({ tokenId: 'fixture', accountId: B });
  await page.getByRole('button', { name: 'Add token' }).click();
  const input = page.getByLabel('User API token');
  await expect(input).toBeFocused();
  await input.fill('fixture-connect-token');
  await page.getByRole('button', { name: 'Save token', exact: true }).click();
  await expect.poll(() => changes).toContainEqual({ token: 'fixture-connect-token' });
  await page.getByRole('button', { name: 'Refresh accounts' }).click();
  await expect.poll(() => changes.at(-1)).toEqual({});
});

test('services tab shows Cloudflare services, coverage and per-account checks', async ({
  page,
}) => {
  await mock(page);
  await page.goto('/connections/cloudflare');
  await page.getByRole('tab', { name: 'Services' }).click();
  const coverage = page.getByRole('region', { name: 'Cloudflare access coverage' });
  await expect(coverage).toContainText(/\d+\/\d+ service checks verified/);
  await expect(coverage).toContainText('Partially verified');
  const services = page.getByRole('region', { name: 'Cloudflare services' });
  await expect(services.getByText('R2', { exact: true })).toBeVisible();
  await expect(services.getByText('D1', { exact: true })).toBeVisible();
  const checks = page.getByRole('region', { name: 'Discovered accounts and service access' });
  const account = checks.locator('details').filter({ hasText: 'default' });
  await account.locator('summary').click();
  await expect(account.getByText('Access rejected', { exact: true }).first()).toBeVisible();
  await expect(
    account.getByText('The provider rejected the credential or its permissions.').first(),
  ).toBeVisible();
});

test('connect wizard discovers accounts from a pasted token', async ({ page }) => {
  let connection: CloudflareConnectionStatus = {
    configured: false,
    accountCount: 0,
    tokens: [],
  };
  const settings: ControlSettings = {
    ...baseSettings,
    credentials: {
      ...baseSettings.credentials,
      accounts: baseSettings.credentials.accounts.filter(
        ({ provider }) => provider !== 'cloudflare',
      ),
      fields: baseSettings.credentials.fields.filter(({ provider }) => provider !== 'cloudflare'),
    },
  };
  await mock(page, { connection, settings, surfaces: [] });
  await page.unroute('**/settings/cloudflare-connection');
  await page.route('**/settings/cloudflare-connection', (route) => {
    const method = route.request().method();
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (method !== 'PUT') return json(route, connection);
    expect(route.request().postDataJSON()).toEqual({ token: 'fixture-wizard-token' });
    connection = connectionStatus();
    return json(route, connection);
  });
  await page.goto('/connections/cloudflare');
  await expect(
    page.getByRole('region', { name: 'Cloudflare connection' }).getByText('Not connected'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Manage tokens' }).click();
  await expect(page.getByRole('tab', { name: 'API tokens' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.getByLabel('User API token').fill('fixture-wizard-token');
  await page.getByRole('button', { name: 'Connect accounts' }).click();
  await expect(page.getByText('2 accounts linked')).toBeVisible();
  await expect(page.getByLabel('User API token')).toHaveCount(0);
});

test('the shared connection deep link opens the API tokens tab', async ({ page }) => {
  await mock(page);
  await page.goto('/connections/cloudflare?tab=tokens#cloudflare-connection');
  await expect(page.getByRole('tab', { name: 'API tokens' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.locator('#cloudflare-connection')).toBeVisible();
});
