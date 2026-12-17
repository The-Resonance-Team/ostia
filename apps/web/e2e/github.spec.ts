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
    provider: 'github',
    account,
    capability: 'compute',
    field: 'githubToken',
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
              accounts: [{ provider: 'github', account, email: null, note: null }],
              fields,
            },
          },
          headers,
        })
      : route.continue(),
  );
  await page.route('**/settings/github-connection/accounts', (route) =>
    isApi(route.request(), '/settings/github-connection/accounts')
      ? route.fulfill({
          json: {
            configured: true,
            accounts: [
              {
                account,
                configured: true,
                scope: { organization: 'octo-org', repository: 'octo-org/control' },
              },
            ],
            checkedAt: '2026-12-17T00:00:00.000Z',
          },
          headers,
        })
      : route.continue(),
  );
}

test('GitHub connect shows the Hub credential field and the workflow scope', async ({ page }) => {
  await mockShell(page);
  await page.route('**/github/products/inventory*', (route) =>
    route.fulfill({
      json: {
        account,
        services: [{ service: 'actions', state: 'ok' }],
        resources: [
          {
            id: 'octo-org/control:161335',
            service: 'actions',
            kind: 'github-workflow',
            name: 'Deploy',
            consoleUrl: 'https://github.com/octo-org/control/actions/workflows/deploy.yml',
            metadata: { Repository: 'octo-org/control', Status: 'active' },
          },
        ],
        partial: false,
        warnings: [],
        pages: 2,
      },
      headers,
    }),
  );
  await page.goto('/connections/github?account=apps');
  await expect(page.getByText('GitHub credentials')).toBeVisible();
  await expect(
    page.getByText('scope: organization octo-org · repository octo-org/control'),
  ).toBeVisible();
  await expect(page.getByText('Deploy')).toBeVisible();
  await expect(page.getByText('Repository: octo-org/control')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open workflow' })).toHaveAttribute(
    'href',
    'https://github.com/octo-org/control/actions/workflows/deploy.yml',
  );
});

test('GitHub verify shows the verified state from a bounded read', async ({ page }) => {
  await mockShell(page);
  await page.route('**/github/products/inventory*', (route) =>
    route.fulfill({
      json: {
        account,
        services: [{ service: 'actions', state: 'ok' }],
        resources: [],
        partial: false,
        warnings: [],
        pages: 1,
      },
      headers,
    }),
  );
  await page.route('**/settings/github-connection/verify*', (route) =>
    isApi(route.request(), '/settings/github-connection/verify')
      ? route.fulfill({
          json: {
            state: 'verified',
            message: 'GitHub accepted the token and Actions read access for 1 repository(ies).',
            checkedAt: '2026-12-17T00:00:00.000Z',
          },
          headers,
        })
      : route.continue(),
  );
  await page.goto('/connections/github?account=apps');
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByText('verified', { exact: true })).toBeVisible();
  await expect(
    page.getByText('GitHub accepted the token and Actions read access for 1 repository(ies).'),
  ).toBeVisible();
});

test('a partial GitHub inventory keeps its workflows and shows the warning', async ({ page }) => {
  await mockShell(page);
  await page.route('**/github/products/inventory*', (route) =>
    route.fulfill({
      json: {
        account,
        services: [
          {
            service: 'actions',
            state: 'partial',
            message: 'GitHub did not return the workflows of octo-org/broken',
          },
        ],
        resources: [
          {
            id: 'octo-org/control:161335',
            service: 'actions',
            kind: 'github-workflow',
            name: 'Deploy',
          },
        ],
        partial: true,
        warnings: ['GitHub did not return the workflows of octo-org/broken: upstream failed'],
        pages: 3,
      },
      headers,
    }),
  );
  await page.goto('/connections/github?account=apps');
  await expect(page.getByText('partial', { exact: true })).toBeVisible();
  await expect(
    page.getByText('GitHub did not return the workflows of octo-org/broken: upstream failed'),
  ).toBeVisible();
  await expect(page.getByText('Deploy')).toBeVisible();
});
