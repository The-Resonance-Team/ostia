import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page, type Route } from '@playwright/test';
import { catalog as baseCatalog, settings, surfaces, verifications } from './services.fixtures';

const CORS = { 'access-control-allow-origin': '*' };
const SHOTS = path.resolve(process.cwd(), '../docs/qa/2026-12-15');

function isApiRequest(request: import('@playwright/test').Request, pathname: string) {
  const url = new URL(request.url());
  return (
    url.pathname.endsWith(pathname) &&
    !url.searchParams.has('_rsc') &&
    request.resourceType() !== 'document'
  );
}

const json = (route: Route, body: unknown) => route.fulfill({ json: body, headers: CORS });

/** One provider entry per name, with every declared capability for Cloudflare. */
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
  { name: 'supabase', capabilities: ['database', 'storage', 'compute'], configured: true },
  { name: 'upstash', capabilities: ['cache', 'queue', 'search'], configured: false },
];

const catalog = {
  ...baseCatalog,
  flows: [
    ...baseCatalog.flows,
    {
      id: 'cloudflare.workers-ai.single-control',
      label: 'Cloudflare Workers AI · Control',
      status: 'enabled' as const,
      provider: 'cloudflare' as const,
      capability: 'ai' as const,
      service: 'workers-ai',
      mode: 'single-account' as const,
      issuer: 'control' as const,
      credential: 'direct' as const,
      input: ['account'],
      permissions: ['workers-ai-read'],
      paths: {},
    },
  ],
};

type Mocks = {
  surfaces?: unknown;
  surfacesStatus?: number;
  catalogStatus?: number;
};

async function mock(page: Page, overrides: Mocks = {}) {
  await page.route('**/providers*', (route) =>
    isApiRequest(route.request(), '/providers') ? json(route, providers) : route.continue(),
  );
  await page.route('**/quotas*', (route) =>
    isApiRequest(route.request(), '/quotas') ? json(route, []) : route.continue(),
  );
  await page.route('**/settings*', (route) =>
    isApiRequest(route.request(), '/settings') ? json(route, settings) : route.continue(),
  );
  await page.route('**/adapter-surfaces*', (route) => {
    if (!isApiRequest(route.request(), '/adapter-surfaces')) return route.continue();
    const status = overrides.surfacesStatus ?? 200;
    return status === 200
      ? json(route, overrides.surfaces ?? surfaces)
      : route.fulfill({ status, json: { message: 'The control API failed' }, headers: CORS });
  });
  await page.route('**/credential-verifications*', (route) =>
    isApiRequest(route.request(), '/credential-verifications')
      ? json(route, verifications)
      : route.continue(),
  );
  await page.route('**/flows/catalog*', (route) => {
    if (!isApiRequest(route.request(), '/flows/catalog')) return route.continue();
    const status = overrides.catalogStatus ?? 200;
    return status === 200
      ? json(route, catalog)
      : route.fulfill({ status, json: { message: 'Catalog failed' }, headers: CORS });
  });
}

async function shot(page: Page, name: string, fullPage = false) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, name), fullPage });
}

const DIRECTORY = '/connections/providers/cloudflare?tab=services';
const rows = (page: Page) =>
  page.locator('tbody tr').filter({ has: page.getByRole('button', { name: /Expand|Collapse/ }) });

test('legacy provider links redirect to the provider path and preserve service filters', async ({
  page,
}) => {
  await mock(page);
  await page.goto('/connections/providers/detail?provider=cloudflare&tab=services&q=r2');
  await expect(page).toHaveURL(/\/connections\/providers\/cloudflare\?tab=services&q=r2$/);
  await expect(page.getByRole('tab', { name: 'Services' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('table', { name: 'Services' })).toContainText('R2');
});

test('Cloudflare keeps account actions together on desktop and mobile', async ({
  page,
}, testInfo) => {
  await mock(page);
  await page.goto('/connections/providers/cloudflare');
  await expect(page.getByRole('tab', { name: 'Accounts' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('link', { name: 'Connect with token' })).toHaveAttribute(
    'href',
    '/connections/providers/cloudflare?tab=tokens#cloudflare-connection',
  );
  await expect(page.getByRole('link', { name: 'default', exact: true })).toBeVisible();
  await expect(page.getByLabel('User API token')).toHaveCount(0);
  await expect(page.getByText('Allowance by service', { exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('cloudflare-accounts-desktop.png') });

  await page.setViewportSize({ width: 390, height: 844 });
  const connectWithToken = page.getByRole('link', { name: 'Connect with token' });
  await expect(connectWithToken).toBeVisible();
  const filters = await page.getByRole('button', { name: 'Unavailable · 1' }).boundingBox();
  const connect = await connectWithToken.boundingBox();
  expect(filters).not.toBeNull();
  expect(connect).not.toBeNull();
  expect(connect!.y).toBeGreaterThanOrEqual(filters!.y + filters!.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: testInfo.outputPath('cloudflare-accounts-mobile.png') });

  await page.getByRole('link', { name: 'default', exact: true }).click();
  const account = page.getByRole('region', { name: 'default', exact: true });
  const accountHeading = account.getByRole('heading', { name: 'default', exact: true });
  const edit = account.getByRole('button', { name: 'Edit account', exact: true });
  await expect(accountHeading).toBeVisible();
  await expect(account.getByText('ops@example.com')).toBeVisible();
  await expect(account.getByRole('link', { name: 'All accounts', exact: true })).toBeVisible();
  await expect(account.getByRole('link', { name: 'Account activity', exact: true })).toBeVisible();
  await expect(account.getByRole('button', { name: 'Delete account', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: testInfo.outputPath('cloudflare-account-detail-mobile.png') });

  await page.setViewportSize({ width: 1440, height: 900 });
  const title = (await accountHeading.boundingBox())!;
  const action = (await edit.boundingBox())!;
  expect(action.x).toBeGreaterThan(title.x + title.width);
  expect(action.y + action.height).toBeGreaterThan(title.y);
  expect(action.y).toBeLessThan(title.y + title.height);
  await page.screenshot({ path: testInfo.outputPath('cloudflare-account-detail-desktop.png') });

  await edit.click();
  await expect(account.getByRole('textbox', { name: 'Email' })).toBeFocused();
  await account.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(edit).toBeFocused();
  await account.getByRole('link', { name: 'All accounts', exact: true }).click();
  await expect(connectWithToken).toBeVisible();
});

test('verified service previews display scoped inventory and provider metadata', async ({
  page,
}) => {
  await mock(page);
  await page.route('**/inventory?*', (route) => {
    if (!isApiRequest(route.request(), '/inventory')) return route.continue();
    const params = new URL(route.request().url()).searchParams;
    expect(Object.fromEntries(params)).toEqual({
      provider: 'cloudflare',
      account: 'personal',
      capability: 'storage',
    });
    return json(route, {
      headroom: 'unknown',
      resources: [
        {
          id: 'reports',
          name: 'reports',
          kind: 'r2-bucket',
          metadata: { Jurisdiction: 'eu', Location: 'weur' },
        },
      ],
    });
  });
  await page.goto(
    '/connections/providers/cloudflare?tab=services&account=personal&capability=storage',
  );
  await expect(page.getByText('Cloudflare resources', { exact: true })).toBeVisible();
  await expect(page.getByText('reports', { exact: true })).toBeVisible();
  await expect(page.getByText('weur', { exact: true })).toBeVisible();
});

test.describe('provider services tab', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('table at 1440x900 shows at least 8 services, light and dark', async ({ page }) => {
    await mock(page);
    await page.goto(DIRECTORY);
    await expect(page.getByRole('tab', { name: 'Services' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByRole('table', { name: 'Services' })).toBeVisible();
    const visible = await rows(page).evaluateAll(
      (list) =>
        list.filter((row) => {
          const box = row.getBoundingClientRect();
          return box.top >= 0 && box.bottom <= window.innerHeight;
        }).length,
    );
    expect(visible).toBeGreaterThanOrEqual(8);
    await shot(page, 'provider-services-after-light.png');
    await page.getByRole('button', { name: 'Toggle theme' }).click();
    await page.getByRole('menuitem', { name: 'Dark' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await shot(page, 'provider-services-after-dark.png');
  });

  test('banner offers connecting a provider with no account and disappears once connected', async ({
    page,
  }) => {
    await mock(page, {
      surfaces: surfaces.map((entry) => Object.assign({}, entry, { configured: false })),
    });
    await page.goto(DIRECTORY);
    const banner = page.getByRole('region', { name: 'Connect Cloudflare' });
    await expect(banner).toHaveCount(1);
    await expect(banner).toContainText('10 services can use it');
    await shot(page, 'provider-services-banner.png');

    await page.unroute('**/adapter-surfaces*');
    await mock(page);
    await page.getByRole('button', { name: 'Refresh services' }).click();
    await expect(page.getByRole('region', { name: 'Connect Cloudflare' })).toHaveCount(0);
  });

  test('a rejected access check reports the provider reason and is not ready', async ({ page }) => {
    await mock(page);
    await page.goto(DIRECTORY);
    const ai = rows(page).filter({ hasText: 'Workers AI' });
    await expect(ai).toHaveCount(1);
    await expect(ai).toContainText('Access rejected');
    await expect(ai).toContainText('The provider rejected the credential or its permissions.');
    await expect(ai).not.toContainText('Ready');
    await expect(ai.getByRole('link', { name: 'Fix' })).toHaveAttribute(
      'href',
      /connections\/providers\/cloudflare\?tab=services&account=default&capability=ai&returnTo=/,
    );
  });

  test('one row per service with every account, expanded on demand', async ({ page }) => {
    await mock(page);
    await page.goto(DIRECTORY);
    const storage = rows(page).filter({ hasText: 'Storage' });
    await expect(storage).toHaveCount(1);
    await expect(storage).toContainText('1/2 ready');
    await storage.getByRole('button', { name: 'Expand Storage' }).click();
    const detail = page.getByRole('region', { name: 'Cloudflare R2' });
    await expect(detail).toContainText('default');
    await expect(detail).toContainText('personal');
    await expect(detail).toContainText('Provision');
    await shot(page, 'provider-services-expanded.png');
  });

  test('filters live in the URL and survive a reload', async ({ page }) => {
    await mock(page);
    await page.goto(DIRECTORY);
    await page.getByLabel('Search services, products, or accounts').fill('r2');
    await page.getByLabel('Search services, products, or accounts').press('Enter');
    await expect(page).toHaveURL(/q=r2/);
    await page.getByLabel('Status').click();
    await page.getByRole('option', { name: 'Partial access', exact: true }).click();
    await expect(page).toHaveURL(/status=partial/);
    await page.reload();
    await expect(page.getByLabel('Status')).toContainText('Partial access');
    await expect(rows(page)).toHaveCount(1);
    await page.getByRole('button', { name: /Reset/ }).click();
    await expect(page).not.toHaveURL(/status|q=/);
    await expect(rows(page).filter({ hasText: 'Storage' })).toHaveCount(1);
  });

  test('shows a loading state while the directory loads', async ({ page }) => {
    await mock(page);
    await page.route('**/adapter-surfaces*', async (route) => {
      if (!isApiRequest(route.request(), '/adapter-surfaces')) return route.continue();
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return route.fulfill({ json: surfaces, headers: CORS });
    });
    await page.goto(DIRECTORY);
    await expect(page.getByLabel('Loading provider')).toBeVisible();
    await expect(page.getByRole('table', { name: 'Services' })).toBeVisible();
  });

  test('an unavailable Flow catalog keeps the directory usable', async ({ page }) => {
    await mock(page, { catalogStatus: 500 });
    await page.goto(DIRECTORY);
    await expect(page.getByText('Access Flows are unavailable.')).toBeVisible();
    await expect(page.getByRole('table', { name: 'Services' })).toBeVisible();
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByText('Access Flows are unavailable.')).toBeVisible();
  });

  test('empty search result and API error state', async ({ page }) => {
    await mock(page);
    await page.goto(DIRECTORY);
    await page.getByLabel('Search services, products, or accounts').fill('no-such-service');
    await expect(page.getByText('No matching services')).toBeVisible();
    await shot(page, 'provider-services-empty.png');
    await page.getByRole('button', { name: 'Reset filters' }).click();
    await page.unroute('**/adapter-surfaces*');
    await mock(page, { surfacesStatus: 500 });
    await page.getByRole('button', { name: 'Refresh services' }).click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Could not load control data' }),
    ).toContainText('The control API failed');
    await shot(page, 'provider-services-error.png');
  });

  test('keyboard reaches the filters and expands a row', async ({ page }) => {
    await mock(page);
    await page.goto(DIRECTORY);
    const expand = page.getByRole('button', { name: 'Expand Storage' });
    await expand.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Collapse Storage' })).toBeFocused();
    await expect(page.getByRole('button', { name: 'Collapse Storage' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await page.getByLabel('Search services, products, or accounts').focus();
    await page.keyboard.type('r2');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/q=r2/);
    await expect(rows(page)).toHaveCount(1);
  });

  test.describe('mobile', () => {
    test.use({ viewport: { width: 390, height: 844 } });
    test('one compact card per service', async ({ page }) => {
      await mock(page);
      await page.goto(DIRECTORY);
      await expect(page.getByRole('table', { name: 'Services' })).toBeHidden();
      const cards = page
        .locator('ul > li')
        .filter({ has: page.getByRole('button', { name: /details for/ }) });
      await expect(cards.first()).toBeVisible();
      expect(await cards.count()).toBeGreaterThan(5);
      await cards
        .first()
        .getByRole('button', { name: /Show details for/ })
        .click();
      await expect(cards.first().getByRole('button', { name: /Hide details for/ })).toBeVisible();
      await shot(page, 'provider-services-mobile.png', true);
    });
  });
});

test('adds several Cloudflare tokens and refreshes without re-entering them', async ({ page }) => {
  await mock(page);
  const changes: unknown[] = [];
  const token = 'cloudflare-shared-fixture-token';
  const extra = 'cloudflare-extra-fixture-token';
  let count = 0;
  const headers = {
    ...CORS,
    'access-control-allow-methods': 'GET,PUT,OPTIONS',
    'access-control-allow-headers': '*',
  };
  await page.route('**/settings/cloudflare-connection', (route) => {
    const method = route.request().method();
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (method === 'PUT') {
      const change = route.request().postDataJSON();
      changes.push(change);
      if (change.token) count += 1;
    }
    return route.fulfill({
      json: {
        configured: count > 0,
        accountCount: count ? count + 1 : 0,
        tokens: Array.from({ length: count }, (_, id) => ({
          id: String(id),
          accountCount: 2,
          discoveryFailed: false,
        })),
      },
      headers,
    });
  });
  await page.goto('/connections/providers/cloudflare?tab=tokens');
  const field = page.getByLabel('User API token');
  await field.fill(token);
  await page.getByRole('button', { name: 'Connect accounts' }).click();
  await expect(page.getByText('2 accounts linked')).toBeVisible();
  await expect(field).toBeHidden();
  await page.getByRole('button', { name: 'Refresh accounts' }).click();
  await expect.poll(() => changes).toEqual([{ token }, {}]);
  await page.getByRole('button', { name: 'Add token' }).click();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('');
  const save = page.getByRole('button', { name: 'Save token', exact: true });
  await expect(save).toBeDisabled();
  await field.fill(extra);
  await save.click();
  await expect(field).toBeHidden();
  await expect(page.getByText('3 accounts linked')).toBeVisible();
  await expect(page.getByText('2 tokens saved')).toBeVisible();
  await expect(
    page
      .getByRole('list', { name: 'Saved Cloudflare tokens' })
      .getByText('Token 2', { exact: true }),
  ).toBeVisible();
  expect(changes).toEqual([{ token }, {}, { token: extra }]);
});

test('lists failed read checks under Unavailable by account and service', async ({ page }) => {
  await mock(page);
  await page.route('**/settings/cloudflare-connection', (route) =>
    json(route, { configured: true, accountCount: 2 }),
  );
  await page.goto('/connections/providers/cloudflare');
  const providerUnavailable = page.getByRole('region', { name: 'Unavailable', exact: true });
  await expect(
    providerUnavailable.getByRole('link', { name: 'default', exact: true }),
  ).toBeVisible();
  await expect(providerUnavailable.getByRole('link', { name: 'R2', exact: true })).toBeVisible();
  await expect(
    providerUnavailable.getByRole('link', { name: 'personal', exact: true }),
  ).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'personal', exact: true })).toBeVisible();

  await page.goto(DIRECTORY);
  await page.getByRole('button', { name: 'Expand Storage' }).click();
  const serviceUnavailable = page.getByRole('list', { name: 'Unavailable accounts' });
  await expect(serviceUnavailable).toContainText('default');
  await expect(serviceUnavailable).not.toContainText('personal');
});

test('Cloudflare provider verification follows primary accounts and keeps linked issues visible', async ({
  page,
}) => {
  const mainId = 'a'.repeat(32);
  const sharedId = 'b'.repeat(32);
  let primaryAccountId = mainId;
  const status = () => ({
    configured: true,
    accountCount: 2,
    accounts: [
      { id: mainId, account: 'default', name: 'Main Cloud' },
      { id: sharedId, account: 'personal', name: 'Shared Cloud' },
    ],
    tokens: [
      {
        id: 'fixture',
        accountCount: 2,
        accountIds: [mainId, sharedId],
        primaryAccountId,
        discoveryFailed: false,
      },
    ],
  });
  const cloudflareSurfaces = surfaces
    .filter(({ provider }) => provider === 'cloudflare')
    .map((surface) =>
      Object.assign({}, surface, {
        configured: true,
        inventory:
          surface.capability === 'notifications' || surface.capability === 'monitoring'
            ? 'configuration'
            : 'remote',
      }),
    );
  await mock(page, { surfaces: cloudflareSurfaces });
  await page.route('**/settings', (route) =>
    json(route, {
      ...settings,
      credentials: { ...settings.credentials, cloudflare: status() },
    }),
  );
  await page.route('**/settings/cloudflare-connection', async (route) => {
    const headers = {
      ...CORS,
      'access-control-allow-methods': 'GET,PATCH,OPTIONS',
      'access-control-allow-headers': '*',
    };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (route.request().method() === 'PATCH') {
      expect(route.request().postDataJSON()).toEqual({ tokenId: 'fixture', accountId: sharedId });
      primaryAccountId = sharedId;
    }
    return route.fulfill({ json: status(), headers });
  });
  await page.route('**/credential-verifications', (route) =>
    json(
      route,
      cloudflareSurfaces
        .filter(({ inventory }) => inventory === 'remote')
        .map(({ provider, account, capability }) => {
          const rejected = account === 'personal' && capability === 'search';
          return {
            provider,
            account,
            capability,
            history: [
              {
                id: `${account}-${capability}`,
                state: rejected ? 'rejected' : 'verified',
                message: rejected ? 'Token cannot list Vectorize indexes (403).' : 'Read accepted.',
                checkedAt: '2026-12-15T09:00:00Z',
                current: true,
              },
            ],
          };
        }),
    ),
  );
  await page.goto('/connections/providers');
  const row = page.getByRole('row', { name: /Cloudflare/ });
  await expect(row.getByText('Verified', { exact: true })).toBeVisible();
  await expect(row.getByText('8/8 primary account service checks verified')).toBeVisible();

  await row.getByRole('link', { name: 'Open', exact: true }).click();
  await expect(
    page
      .getByRole('region', { name: 'Primary accounts' })
      .getByRole('link', { name: 'Main Cloud' }),
  ).toBeVisible();
  const linked = page.getByRole('region', { name: 'Linked accounts' });
  await expect(linked.getByRole('link', { name: 'Shared Cloud' })).toBeVisible();
  await expect(linked.getByText('Token cannot list Vectorize indexes (403).')).toBeVisible();
  await page.getByRole('tab', { name: 'API tokens' }).click();
  const primary = page.getByRole('combobox', { name: 'Primary account for token 1' });
  await expect(primary).toHaveValue(mainId);
  await primary.selectOption(sharedId);
  await expect(page.getByText('7/8 primary account service checks verified')).toBeVisible();
  await page.getByRole('tab', { name: 'Accounts', exact: true }).click();
  await expect(
    page
      .getByRole('region', { name: 'Primary accounts' })
      .getByRole('link', { name: 'Shared Cloud' }),
  ).toBeVisible();
});

test('imports and checks several Cloudflare accounts from the provider page', async ({ page }) => {
  await mock(page);
  let connected = false;
  let checked = false;
  const submissions: unknown[] = [];
  const verificationRequests: unknown[] = [];
  const token = 'fixture-cloudflare-shared-token';
  const linked = ['linked-one', 'linked-two'];
  const now = '2026-12-15T09:00:00.000Z';
  const headers = {
    ...CORS,
    'access-control-allow-methods': 'GET,PUT,OPTIONS',
    'access-control-allow-headers': '*',
  };
  await page.route('**/settings', (route) =>
    json(route, {
      ...settings,
      credentials: {
        ...settings.credentials,
        accounts: connected
          ? [
              ...settings.credentials.accounts,
              { provider: 'cloudflare', account: 'linked-one', note: null, email: null },
              { provider: 'cloudflare', account: 'linked-two', note: null, email: null },
            ]
          : settings.credentials.accounts,
        fields: connected
          ? [
              ...settings.credentials.fields,
              ...['linked-one', 'linked-two'].map((account) => ({
                provider: 'cloudflare',
                account,
                capability: 'storage',
                field: 'cloudflareApiToken',
                configured: true,
                required: true,
                source: 'file',
                shared: true,
              })),
            ]
          : settings.credentials.fields,
      },
    }),
  );
  await page.route('**/settings/cloudflare-connection', (route) => {
    const method = route.request().method();
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (method === 'PUT') {
      submissions.push(route.request().postDataJSON());
      connected = true;
    }
    return route.fulfill({
      json: {
        configured: connected,
        accountCount: connected ? 2 : 0,
        syncedAccounts: method === 'PUT' ? ['linked-one', 'linked-two'] : undefined,
      },
      headers,
    });
  });

  await page.route('**/adapter-surfaces', (route) =>
    json(route, [
      ...surfaces,
      ...(connected
        ? linked.map((account) =>
            Object.assign(
              {},
              surfaces.find(
                ({ provider, capability }) => provider === 'cloudflare' && capability === 'storage',
              ),
              { account, configured: true },
            ),
          )
        : []),
    ]),
  );
  await page.route('**/credential-verifications', (route) => {
    const method = route.request().method();
    if (method === 'OPTIONS') {
      return route.fulfill({
        status: 204,
        headers: { ...headers, 'access-control-allow-methods': 'POST,OPTIONS' },
      });
    }
    const results = linked.map((account) => ({
      provider: 'cloudflare',
      account,
      capability: 'storage',
      state: 'verified',
      message: 'Fixture check',
      checkedAt: now,
    }));
    if (method === 'POST') {
      verificationRequests.push(route.request().postDataJSON());
      checked = true;
      return route.fulfill({ json: results, headers });
    }
    return json(route, [
      ...verifications,
      ...(checked
        ? results.map(({ provider, account, capability, ...result }) => ({
            provider,
            account,
            capability,
            history: [{ ...result, current: true, id: account }],
          }))
        : []),
    ]);
  });
  await page.goto('/connections/providers');
  await page
    .getByRole('row', { name: /Cloudflare/ })
    .getByRole('link', { name: 'Connect', exact: true })
    .click();
  const input = page.getByLabel('User API token');
  await expect(page.getByLabel('Account label')).toBeHidden();
  await input.fill(token);
  await page.getByRole('button', { name: 'Connect accounts' }).click();
  await expect(page.getByText('2 accounts linked')).toBeVisible();
  await expect(input).toBeHidden();
  expect(submissions).toEqual([{ token }]);
  expect(verificationRequests).toEqual([]);
  await page.getByRole('button', { name: 'Verify access' }).click();
  await expect(page.getByText('2/2 service connections verified.')).toBeVisible();
  expect(verificationRequests).toEqual([{ provider: 'cloudflare' }]);
  const checks = page.getByRole('region', { name: 'Discovered accounts and service access' });
  for (const account of ['linked-one', 'linked-two']) {
    const accountChecks = checks.locator('details').filter({ hasText: account });
    await accountChecks.locator('summary').click();
    await expect(accountChecks.getByRole('link', { name: 'R2', exact: true })).toBeVisible();
    await expect(accountChecks.getByText('Verified', { exact: true })).toBeVisible();
  }
  await page.getByRole('tab', { name: 'Accounts', exact: true }).click();
  for (const name of ['linked-one', 'linked-two']) {
    await expect(page.getByRole('link', { name, exact: true })).toBeVisible();
  }
});

test('connects another account for a fully configured provider and opens two of its services', async ({
  page,
}) => {
  await mock(page, {
    surfaces: surfaces.map((surface) =>
      surface.provider === 'supabase' ? Object.assign({}, surface, { configured: true }) : surface,
    ),
  });
  const account = { provider: 'supabase' as const, account: 'work', note: null, email: null };
  const submissions: unknown[] = [];
  const headers = {
    ...CORS,
    'access-control-allow-methods': 'GET,POST,OPTIONS',
    'access-control-allow-headers': '*',
  };
  await page.route('**/settings/accounts', (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    submissions.push(route.request().postDataJSON());
    return route.fulfill({ json: account, headers });
  });
  await page.route('**/settings', (route) => {
    const credentials = settings.credentials;
    const fields = credentials.fields.filter((field) => field.provider === 'supabase');
    return json(route, {
      ...settings,
      credentials: submissions.length
        ? {
            ...credentials,
            accounts: [...credentials.accounts, account],
            fields: [
              ...credentials.fields,
              ...fields.map((field) =>
                Object.assign({}, field, {
                  account: account.account,
                  configured: false,
                  source: 'missing',
                }),
              ),
            ],
          }
        : credentials,
    });
  });
  await page.route('**/control-changes', (route) => json(route, []));

  await page.goto('/connections/providers');
  await expect(page.getByRole('textbox', { name: 'Account label' })).toHaveCount(0);
  const provider = page.getByRole('row', { name: /Supabase/ });
  await expect(provider).toContainText('3/3');
  await provider.getByRole('link', { name: 'Connect', exact: true }).click();
  await page.getByLabel('Account label').fill('work');
  await page.getByRole('button', { name: 'Add account', exact: true }).click();
  await expect(page.getByText('Service connections', { exact: true })).toBeVisible();

  for (const [name, capability] of [
    ['Supabase Postgres', 'database'],
    ['Supabase Storage', 'storage'],
  ]) {
    const row = page.getByRole('listitem').filter({ hasText: name });
    await row.getByRole('link', { name: 'Connect', exact: true }).click();
    await expect(page).toHaveURL(new RegExp('tab=services&account=work&capability=' + capability));
    await expect(page.getByLabel('Supabase access token')).toBeVisible();
    await page.getByRole('link', { name: 'Back', exact: true }).click();
  }
  await page.getByRole('link', { name: 'Account activity', exact: true }).click();
  await expect(page.getByText('Connection activity', { exact: true })).toBeVisible();
  expect(submissions).toEqual([{ provider: 'supabase', account: 'work' }]);
});

test('compact mobile filters find services with partial access', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mock(page);
  await page.goto(DIRECTORY);
  const filters = page.getByRole('button', { name: 'Filters', exact: true });
  const status = page.getByRole('combobox', { name: 'Status' });
  await expect(filters).toBeVisible();
  await expect(status).toBeHidden();
  await filters.click();
  await status.click();
  await page.getByRole('option', { name: 'Partial access', exact: true }).click();
  await expect(page).toHaveURL(/status=partial/);
  await expect(page.getByRole('listitem').getByText('R2', { exact: true })).toBeVisible();
  await expect(page.getByText('DNS & CDN', { exact: true })).toBeHidden();
});
