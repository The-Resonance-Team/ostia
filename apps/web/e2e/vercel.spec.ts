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
    provider: 'vercel',
    account,
    capability: 'compute',
    field: 'vercelToken',
    configured: true,
    required: true,
    source: 'file',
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
              accounts: [{ provider: 'vercel', account, email: null, note: null }],
              fields,
            },
          },
          headers,
        })
      : route.continue(),
  );
  await page.route('**/settings/vercel-connection/accounts', (route) =>
    isApi(route.request(), '/settings/vercel-connection/accounts')
      ? route.fulfill({
          json: {
            configured: true,
            accounts: [
              {
                account,
                configured: true,
                scope: { teamId: 'team_fixture', projectId: 'prj_fixture' },
              },
            ],
            checkedAt: '2026-12-17T00:00:00.000Z',
          },
          headers,
        })
      : route.continue(),
  );
}

test('Vercel connect shows the Hub credential field and the team/project scope', async ({
  page,
}) => {
  await mockShell(page);
  await page.route('**/vercel/products/inventory*', (route) =>
    route.fulfill({
      json: {
        account,
        services: [
          { service: 'deployments', state: 'ok' },
          { service: 'notifications', state: 'config-only', message: 'Configuration only' },
          { service: 'observability', state: 'config-only', message: 'Configuration only' },
        ],
        resources: [
          {
            id: 'dpl_1',
            service: 'deployments',
            kind: 'vercel-deployment',
            name: 'web',
            consoleUrl: 'https://web-9jaeg38me.vercel.app',
            metadata: { Status: 'READY', Environment: 'production' },
          },
        ],
        partial: false,
        warnings: [],
        pages: 1,
      },
      headers,
    }),
  );
  await page.goto('/connections/vercel?account=apps');
  await expect(page.getByText('Vercel credentials')).toBeVisible();
  await expect(page.getByText('scope: team team_fixture · project prj_fixture')).toBeVisible();
  await expect(page.getByText('web')).toBeVisible();
  await expect(page.getByText('Status: READY')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open deployment' })).toHaveAttribute(
    'href',
    'https://web-9jaeg38me.vercel.app',
  );
  await expect(page.getByText('notifications: config-only')).toBeVisible();
});

test('Vercel verify shows the verified state from a bounded read', async ({ page }) => {
  await mockShell(page);
  await page.route('**/vercel/products/inventory*', (route) =>
    route.fulfill({
      json: {
        account,
        services: [{ service: 'deployments', state: 'ok' }],
        resources: [],
        partial: false,
        warnings: [],
        pages: 1,
      },
      headers,
    }),
  );
  await page.route('**/settings/vercel-connection/verify*', (route) =>
    isApi(route.request(), '/settings/vercel-connection/verify')
      ? route.fulfill({
          json: {
            state: 'verified',
            message: 'Vercel accepted the token for team team_fixture.',
            checkedAt: '2026-12-17T00:00:00.000Z',
          },
          headers,
        })
      : route.continue(),
  );
  await page.goto('/connections/vercel?account=apps');
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByText('verified', { exact: true })).toBeVisible();
  await expect(page.getByText('Vercel accepted the token for team team_fixture.')).toBeVisible();
});

test('a partial Vercel inventory keeps its deployments and shows the warning', async ({ page }) => {
  await mockShell(page);
  await page.route('**/vercel/products/inventory*', (route) =>
    route.fulfill({
      json: {
        account,
        services: [
          { service: 'deployments', state: 'partial', message: 'Vercel stopped after 1 page(s)' },
        ],
        resources: [
          { id: 'dpl_1', service: 'deployments', kind: 'vercel-deployment', name: 'web' },
        ],
        partial: true,
        warnings: ['Vercel stopped after 1 page(s): Vercel deployment list failed with 500'],
        pages: 1,
      },
      headers,
    }),
  );
  await page.goto('/connections/vercel?account=apps');
  await expect(page.getByText('partial', { exact: true })).toBeVisible();
  await expect(
    page.getByText('Vercel stopped after 1 page(s): Vercel deployment list failed with 500'),
  ).toBeVisible();
  await expect(page.getByText('web')).toBeVisible();
});
