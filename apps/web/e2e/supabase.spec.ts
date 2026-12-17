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
    provider: 'supabase',
    account,
    capability: 'database',
    field: 'supabaseAccessToken',
    configured: true,
    required: true,
    source: 'file',
  },
  {
    provider: 'supabase',
    account,
    capability: 'database',
    field: 'supabaseProjectRef',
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
              accounts: [{ provider: 'supabase', account, email: null, note: null }],
              fields,
            },
          },
          headers,
        })
      : route.continue(),
  );
  await page.route('**/settings/supabase-connection/accounts', (route) =>
    isApi(route.request(), '/settings/supabase-connection/accounts')
      ? route.fulfill({
          json: {
            configured: true,
            accounts: [
              {
                account,
                configured: true,
                scope: { projectRef: 'abcdefghijklmnopqrst' },
                storage: { configured: true },
              },
            ],
            checkedAt: '2026-12-17T00:00:00.000Z',
          },
          headers,
        })
      : route.continue(),
  );
}

const inventory = (partial: boolean) => ({
  account,
  services: [
    { service: 'database', state: 'ok' },
    { service: 'storage', state: 'ok' },
    {
      service: 'compute',
      state: partial ? 'unavailable' : 'ok',
      ...(partial ? { message: 'Supabase edge function list failed with 403' } : {}),
    },
  ],
  resources: [
    {
      id: 'abcdefghijklmnopqrst',
      service: 'database',
      kind: 'supabase-project',
      name: 'app',
      metadata: { Region: 'us-east-1' },
    },
    { id: 'avatars', service: 'storage', kind: 'storage-bucket', name: 'avatars' },
    ...(partial
      ? []
      : [{ id: 'fn-1', service: 'compute', kind: 'edge-function', name: 'hello-world' }]),
  ],
  partial,
  warnings: partial
    ? ['Could not read Supabase compute. Supabase edge function list failed with 403']
    : [],
});

test('Supabase inventory lists the project, bucket and function', async ({ page }) => {
  await mockShell(page);
  await page.route('**/supabase/products/inventory*', (route) =>
    route.fulfill({ json: inventory(false), headers }),
  );
  await page.goto('/connections/supabase?account=apps');
  await expect(page.getByRole('textbox', { name: 'Supabase access token' })).toBeVisible();
  await expect(
    page.getByText('project abcdefghijklmnopqrst · organization any · storage key set'),
  ).toBeVisible();
  await expect(page.getByText('app (database)')).toBeVisible();
  await expect(page.getByText('hello-world (compute)')).toBeVisible();
  await expect(page.getByText('Region: us-east-1')).toBeVisible();
});

test('a denied Supabase surface is partial, not empty', async ({ page }) => {
  await mockShell(page);
  await page.route('**/supabase/products/inventory*', (route) =>
    route.fulfill({ json: inventory(true), headers }),
  );
  await page.goto('/connections/supabase?account=apps');
  await expect(page.getByText('partial', { exact: true })).toBeVisible();
  await expect(page.getByText('avatars (storage)')).toBeVisible();
  await expect(
    page.getByText('compute: Supabase edge function list failed with 403'),
  ).toBeVisible();
});

test('the bucket action posts the Account, action and bucket', async ({ page }) => {
  await mockShell(page);
  await page.route('**/supabase/products/inventory*', (route) =>
    route.fulfill({ json: inventory(false), headers }),
  );
  await page.route('**/supabase/products/actions', (route) => {
    expect(route.request().postDataJSON()).toEqual({
      account,
      action: 'create-bucket',
      bucket: 'assets',
    });
    return route.fulfill({
      json: { action: 'create-bucket', supported: true, detail: { bucket: 'assets', status: 200 } },
      headers,
    });
  });
  await page.goto('/connections/supabase?account=apps');
  await page.getByLabel('Bucket name').fill('assets');
  await page.getByRole('button', { name: 'Create bucket' }).click();
  await expect(page.getByText('create-bucket: done')).toBeVisible();
});
