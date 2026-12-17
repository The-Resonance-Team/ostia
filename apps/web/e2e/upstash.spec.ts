import { expect, test, type Page } from '@playwright/test';
import type { AdapterSurface, InventoryReport } from '@ostia/contracts';
import { settings } from './services.fixtures';

const provider = 'upstash';
const account = 'apps';
const inventory = `/inventory?provider=${provider}&account=${account}`;
const connections = `/connections/providers/${provider}`;

const upstashSurfaces: AdapterSurface[] = [
  {
    provider,
    account,
    capability: 'cache',
    configured: true,
    inventory: 'remote',
    act: true,
    provisionKinds: [],
  },
  {
    provider,
    account,
    capability: 'queue',
    configured: true,
    inventory: 'remote',
    act: false,
    provisionKinds: [],
  },
  {
    provider,
    account,
    capability: 'search',
    configured: true,
    inventory: 'remote',
    act: false,
    provisionKinds: [],
  },
];

function isApi(request: import('@playwright/test').Request, pathname: string) {
  const url = new URL(request.url());
  return (
    url.pathname.endsWith(pathname) &&
    !url.searchParams.has('_rsc') &&
    request.resourceType() !== 'document'
  );
}

async function mockShell(page: Page, fields: unknown[] = []) {
  const headers = { 'access-control-allow-origin': '*' };
  const accounts = [{ provider, account, email: 'ops@example.test', note: null }];
  await page.route('**/providers', (route) =>
    isApi(route.request(), '/providers')
      ? route.fulfill({
          json: [{ name: provider, configured: true, capabilities: ['cache', 'queue', 'search'] }],
          headers,
        })
      : route.continue(),
  );
  await page.route('**/settings', (route) =>
    isApi(route.request(), '/settings')
      ? route.fulfill({
          json: {
            ...settings,
            credentials: { ...settings.credentials, accounts, fields },
          },
          headers,
        })
      : route.continue(),
  );
  await page.route('**/settings/accounts', (route) => {
    if (!isApi(route.request(), '/settings/accounts')) return route.continue();
    expect(route.request().postDataJSON()).toMatchObject({ provider, account });
    return route.fulfill({
      json: { provider, account, email: 'ops@example.test', note: null },
      headers,
    });
  });
  await page.route('**/adapter-surfaces', (route) =>
    isApi(route.request(), '/adapter-surfaces')
      ? route.fulfill({ json: upstashSurfaces, headers })
      : route.continue(),
  );
  await page.route('**/credential-verifications', (route) =>
    isApi(route.request(), '/credential-verifications')
      ? route.fulfill({ json: [], headers })
      : route.continue(),
  );
  await page.route('**/quotas*', (route) =>
    isApi(route.request(), '/quotas') ? route.fulfill({ json: [], headers }) : route.continue(),
  );
}

async function upstashInventory(page: Page, report: InventoryReport, isUnavailable = () => false) {
  const requests: URL[] = [];
  const headers = { 'access-control-allow-origin': '*' };
  await page.route('**/adapter-surfaces', (route) =>
    isApi(route.request(), '/adapter-surfaces')
      ? route.fulfill({ json: upstashSurfaces, headers })
      : route.continue(),
  );
  await page.route('**/inventory?*', (route) => {
    if (route.request().resourceType() !== 'fetch') return route.continue();
    requests.push(new URL(route.request().url()));
    if (isUnavailable())
      return route.fulfill({
        status: 502,
        json: { message: 'Provider inventory unavailable' },
        headers,
      });
    return route.fulfill({ json: report, headers });
  });
  return requests;
}

test('Upstash connect creates the account and saves the management credentials', async ({
  page,
}) => {
  const fields = [
    {
      provider,
      account,
      capability: 'cache',
      field: 'upstashEmail',
      configured: false,
      required: true,
      source: 'missing',
    },
    {
      provider,
      account,
      capability: 'cache',
      field: 'upstashApiKey',
      configured: false,
      required: true,
      source: 'missing',
    },
  ];
  await mockShell(page, fields);
  await page.goto(connections);
  await page.getByRole('button', { name: 'Connect account', exact: true }).click();
  await page.getByLabel('Account label').fill(account);
  await page.getByRole('button', { name: 'Add account' }).click();
  await expect(page).toHaveURL(new RegExp(`account=${account}`, 'u'));
  await page.goto(`${connections}?tab=services&account=${account}&capability=cache`);
  await expect(page).toHaveURL(new RegExp(`capability=cache`, 'u'));
  await page.getByLabel('Upstash account email').fill('ops@example.test');
  await page.getByLabel('Developer API key').fill('api-key-fixture');
  await page.route('**/settings/service-credentials', (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      provider,
      account,
      capability: 'cache',
      fields: [
        { field: 'upstashEmail', value: 'ops@example.test' },
        { field: 'upstashApiKey', value: 'api-key-fixture' },
      ],
    });
    return route.fulfill({
      json: fields.map((entry) => ({ ...entry, configured: true, source: 'file' })),
      headers: { 'access-control-allow-origin': '*' },
    });
  });
  await page.getByRole('button', { name: 'Save credentials' }).click();
  await expect(page.getByText('Credentials saved.')).toBeVisible();
});

test('Upstash inventory lists Redis databases with the account scope', async ({ page }) => {
  const requests = await upstashInventory(page, {
    headroom: 'unknown',
    resources: [
      {
        id: 'db-1',
        name: 'cache',
        kind: 'redis-database',
        metadata: { Region: 'us-east-1', Status: 'active', Type: 'free' },
      },
      { id: 'qstash-1', name: 'customer', kind: 'qstash-user', metadata: { Active: true } },
    ],
  });
  await page.goto(`${inventory}&capability=cache`);
  await expect(page.getByText('Provider allowance unknown')).toBeVisible();
  await page.getByRole('link', { name: /cache/ }).click();
  const detail = page.getByRole('dialog', { name: /cache/u });
  await expect(detail.getByText('Region', { exact: true })).toBeVisible();
  await expect(detail.getByText('us-east-1', { exact: true })).toBeVisible();
  expect(requests[0]?.searchParams.get('account')).toBe(account);
  expect(requests[0]?.searchParams.get('capability')).toBe('cache');
});

test('a partial Upstash response preserves resources with a warning', async ({ page }) => {
  await upstashInventory(page, {
    headroom: 'unknown',
    resources: [{ id: 'db-1', name: 'cache', kind: 'redis-database' }],
    warnings: ['Could not read Upstash vector. Upstash Vector index list failed: denied'],
  });
  await page.goto(`${inventory}&capability=cache`);
  await expect(page.getByText('Partial inventory', { exact: true })).toBeVisible();
  await expect(
    page.getByText('Could not read Upstash vector. Upstash Vector index list failed: denied'),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: /cache/ })).toBeVisible();
});

test('an empty Upstash inventory is a successful empty scope', async ({ page }) => {
  await upstashInventory(page, { headroom: 'unknown', resources: [] });
  await page.goto(`${inventory}&capability=cache`);
  await expect(page.getByText('No resources returned', { exact: true })).toBeVisible();
  await expect(page.getByText('Could not read resources', { exact: true })).toHaveCount(0);
});
