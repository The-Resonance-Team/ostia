import { expect, test, type Page } from '@playwright/test';
import { settings } from './services.fixtures';

const headers = { 'access-control-allow-origin': '*' };
const account = 'apps';

function isApi(request: import('@playwright/test').Request, pathname: string) {
  const url = new URL(request.url());
  return (
    url.pathname.endsWith(pathname) &&
    !url.searchParams.has('_rsc') &&
    request.resourceType() !== 'document'
  );
}

const fields = [
  {
    provider: 'neon',
    account,
    capability: 'database',
    field: 'neonApiKey',
    configured: true,
    required: true,
    source: 'file',
  },
  {
    provider: 'neon',
    account,
    capability: 'database',
    field: 'neonProjectId',
    configured: false,
    required: false,
    source: 'missing',
  },
];

async function mockShell(page: Page) {
  await page.route('**/settings', (route) =>
    isApi(route.request(), '/settings')
      ? route.fulfill({
          json: {
            ...settings,
            credentials: {
              ...settings.credentials,
              accounts: [{ provider: 'neon', account, email: null, note: null }],
              fields,
            },
          },
          headers,
        })
      : route.continue(),
  );
  await page.route('**/settings/neon-connection/accounts', (route) =>
    isApi(route.request(), '/settings/neon-connection/accounts')
      ? route.fulfill({
          json: {
            configured: true,
            accounts: [
              {
                account,
                configured: true,
                scope: { projectId: 'shiny-wind-028834' },
              },
            ],
            checkedAt: '2026-12-17T00:00:00.000Z',
          },
          headers,
        })
      : route.continue(),
  );
}

test('Neon connect shows the Hub credential fields and the Account scope', async ({ page }) => {
  await mockShell(page);
  await page.route('**/neon/products/inventory*', (route) =>
    route.fulfill({
      json: {
        account,
        services: [{ service: 'database', state: 'ok' }],
        resources: [
          {
            id: 'shiny-wind-028834',
            service: 'database',
            kind: 'neon-project',
            name: 'app',
            metadata: { Region: 'aws-us-east-2', 'Postgres version': 17 },
          },
        ],
        partial: false,
        warnings: [],
        pages: 1,
      },
      headers,
    }),
  );
  await page.goto('/connections/neon?account=apps');
  await expect(page.getByRole('textbox', { name: 'Neon Api Key' })).toBeVisible();
  await expect(page.getByText('scope: project shiny-wind-028834 · organization any')).toBeVisible();
  await expect(page.getByText('app')).toBeVisible();
  await expect(page.getByText('Region: aws-us-east-2')).toBeVisible();
  await expect(page.getByText('1 project(s) in 1 page(s)')).toBeVisible();
});

test('Neon verify shows the verified state from a bounded read', async ({ page }) => {
  await mockShell(page);
  await page.route('**/neon/products/inventory*', (route) =>
    route.fulfill({
      json: {
        account,
        services: [{ service: 'database', state: 'ok' }],
        resources: [],
        partial: false,
        warnings: [],
        pages: 1,
      },
      headers,
    }),
  );
  await page.route('**/settings/neon-connection/verify*', (route) =>
    isApi(route.request(), '/settings/neon-connection/verify')
      ? route.fulfill({
          json: {
            state: 'verified',
            message: 'Neon accepted the key; 3 project(s) are visible.',
            checkedAt: '2026-12-17T00:00:00.000Z',
          },
          headers,
        })
      : route.continue(),
  );
  await page.goto('/connections/neon?account=apps');
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByText('verified', { exact: true })).toBeVisible();
  await expect(page.getByText('Neon accepted the key; 3 project(s) are visible.')).toBeVisible();
});

test('a partial Neon inventory keeps its projects and shows the warning', async ({ page }) => {
  await mockShell(page);
  await page.route('**/neon/products/inventory*', (route) =>
    route.fulfill({
      json: {
        account,
        services: [
          { service: 'database', state: 'partial', message: 'Neon stopped after 1 page(s)' },
        ],
        resources: [{ id: 'p1', service: 'database', kind: 'neon-project', name: 'app' }],
        partial: true,
        warnings: ['Neon stopped after 1 page(s): rate limited'],
        pages: 1,
      },
      headers,
    }),
  );
  await page.goto('/connections/neon?account=apps');
  await expect(page.getByText('partial', { exact: true })).toBeVisible();
  await expect(page.getByText('Neon stopped after 1 page(s): rate limited')).toBeVisible();
  await expect(page.getByText('app')).toBeVisible();
});
