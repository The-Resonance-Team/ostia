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
    provider: 'google-cloud',
    account,
    capability: 'compute',
    field: 'googleCloudProjectId',
    configured: true,
    required: true,
    source: 'file',
  },
  {
    provider: 'google-cloud',
    account,
    capability: 'compute',
    field: 'googleCloudServiceAccountKey',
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
              accounts: [{ provider: 'google-cloud', account, email: null, note: null }],
              fields,
            },
          },
          headers,
        })
      : route.continue(),
  );
  await page.route('**/settings/google-cloud-connection/accounts', (route) =>
    isApi(route.request(), '/settings/google-cloud-connection/accounts')
      ? route.fulfill({
          json: {
            configured: true,
            accounts: [{ account, configured: true, scope: { projectId: 'fixture-project' } }],
            checkedAt: '2026-12-17T00:00:00.000Z',
          },
          headers,
        })
      : route.continue(),
  );
}

test('Google Cloud connect shows the Hub credential fields and the project scope', async ({
  page,
}) => {
  await mockShell(page);
  await page.route('**/google-cloud/products/inventory*', (route) =>
    route.fulfill({
      json: {
        account,
        services: [{ service: 'storage', state: 'ok' }],
        resources: [
          {
            id: '//storage.googleapis.com/project-media',
            service: 'storage',
            kind: 'Bucket',
            name: 'project-media',
            metadata: { Project: 'fixture-project', 'Storage class': 'STANDARD' },
          },
        ],
        partial: false,
        warnings: [],
        pages: 1,
      },
      headers,
    }),
  );
  await page.goto('/connections/google-cloud?account=apps');
  await expect(page.getByRole('textbox', { name: 'Google Cloud service account' })).toBeVisible();
  await expect(page.getByText('scope: project fixture-project')).toBeVisible();
  await expect(page.getByText('project-media')).toBeVisible();
  await expect(page.getByText('Storage class: STANDARD')).toBeVisible();
  await expect(page.getByText('1 asset(s) in 1 page(s)')).toBeVisible();
});

test('Google Cloud verify shows the verified state from a bounded read', async ({ page }) => {
  await mockShell(page);
  await page.route('**/google-cloud/products/inventory*', (route) =>
    route.fulfill({
      json: {
        account,
        services: [{ service: 'storage', state: 'ok' }],
        resources: [],
        partial: false,
        warnings: [],
        pages: 1,
      },
      headers,
    }),
  );
  await page.route('**/settings/google-cloud-connection/verify*', (route) =>
    isApi(route.request(), '/settings/google-cloud-connection/verify')
      ? route.fulfill({
          json: {
            state: 'verified',
            message: 'Google Cloud accepted the service account for projects/fixture-project.',
            checkedAt: '2026-12-17T00:00:00.000Z',
          },
          headers,
        })
      : route.continue(),
  );
  await page.goto('/connections/google-cloud?account=apps');
  await page.getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByText('verified', { exact: true })).toBeVisible();
  await expect(
    page.getByText('Google Cloud accepted the service account for projects/fixture-project.'),
  ).toBeVisible();
});

test('a partial Google Cloud inventory keeps its assets and shows the warning', async ({
  page,
}) => {
  await mockShell(page);
  await page.route('**/google-cloud/products/inventory*', (route) =>
    route.fulfill({
      json: {
        account,
        services: [
          {
            service: 'compute',
            state: 'partial',
            message: 'Google Cloud stopped after 1 page(s) of compute',
          },
          { service: 'storage', state: 'ok' },
        ],
        resources: [
          {
            id: '//compute.googleapis.com/instances/vm-1',
            service: 'compute',
            kind: 'Instance',
            name: 'vm-1',
          },
        ],
        partial: true,
        warnings: [
          'Google Cloud stopped after 1 page(s) of compute: Google Cloud Asset Inventory failed with 403 Forbidden',
        ],
        pages: 7,
      },
      headers,
    }),
  );
  await page.goto('/connections/google-cloud?account=apps');
  await expect(page.getByText('partial', { exact: true })).toBeVisible();
  await expect(
    page.getByText(
      'Google Cloud stopped after 1 page(s) of compute: Google Cloud Asset Inventory failed with 403 Forbidden',
    ),
  ).toBeVisible();
  await expect(page.getByText('vm-1')).toBeVisible();
});
