import { expect, test, type Page, type Route } from '@playwright/test';
import type {
  CloudflareInventoryResource,
  CloudflareInventoryResponse,
  CloudflareProductCatalog,
  CloudflareProductInventory,
  R2AccessKeyIssued,
  R2AccessKeySummary,
  R2BucketPolicy,
} from '@ostia/contracts';
import { settings as baseSettings, surfaces, verifications } from './services.fixtures';

const CORS = { 'access-control-allow-origin': '*' };
const ACCOUNT = 'a'.repeat(32);
const NOW = '2026-12-16T00:00:00.000Z';

function isApiRequest(request: import('@playwright/test').Request, pathname: string) {
  const url = new URL(request.url());
  return (
    url.pathname.endsWith(pathname) &&
    !url.searchParams.has('_rsc') &&
    request.resourceType() !== 'document'
  );
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, json: body, headers: CORS });

const catalog: CloudflareProductCatalog = {
  configured: true,
  accountCount: 1,
  products: [
    {
      id: 'r2',
      label: 'R2',
      capability: 'storage',
      kinds: ['r2-bucket'],
      paging: 'cursor',
      actions: ['policy', 'issue-key', 'revoke-key'],
      paths: {
        'existing-bucket': { status: 'enabled' },
        'new-bucket': {
          status: 'disabled',
          reason: 'This provisioning path needs measured R2 allowance.',
        },
      },
    },
    {
      id: 'd1',
      label: 'D1',
      capability: 'database',
      kinds: ['d1'],
      paging: 'page-total-pages',
      actions: ['create', 'delete'],
    },
    {
      id: 'kv',
      label: 'Workers KV',
      capability: 'cache',
      kinds: ['kv-namespace'],
      paging: 'page-total-count',
      actions: ['create', 'delete'],
    },
  ],
  r2: {
    paths: {
      'existing-bucket': { status: 'enabled' },
      'new-bucket': {
        status: 'disabled',
        reason: 'This provisioning path needs measured R2 allowance.',
      },
    },
  },
};

function resource(
  product: 'r2' | 'd1' | 'kv',
  id: string,
  name: string,
  kind: string,
): CloudflareInventoryResource {
  const metadata: Record<string, string> =
    product === 'r2' ? { Jurisdiction: 'default' } : { Created: NOW };
  return { id, product, kind, name, metadata };
}

const inventory = (): CloudflareInventoryResponse => ({
  account: 'default',
  accountId: ACCOUNT,
  partial: true,
  products: [
    {
      product: 'r2',
      state: 'ok',
      resources: [resource('r2', 'reports', 'reports', 'r2-bucket')],
      next: 'c:next',
    },
    {
      product: 'd1',
      state: 'ok',
      resources: [resource('d1', 'db-1', 'db-1', 'd1')],
    },
    { product: 'kv', state: 'failed', resources: [], error: 'KV read was denied' },
  ],
});

const retriedInventory = (): CloudflareInventoryResponse => ({
  ...inventory(),
  partial: false,
  products: inventory().products.map((entry) =>
    entry.product === 'kv'
      ? {
          product: 'kv',
          state: 'ok',
          resources: [resource('kv', 'kv-1', 'namespace-1', 'kv-namespace')],
        }
      : entry,
  ),
});

const r2NextPage: CloudflareProductInventory = {
  product: 'r2',
  state: 'ok',
  resources: [resource('r2', 'backups', 'backups', 'r2-bucket')],
};

const policy: R2BucketPolicy = {
  account: 'default',
  accountId: ACCOUNT,
  bucket: 'reports',
  jurisdiction: 'default',
  endpoint: 'https://' + ACCOUNT + '.r2.cloudflarestorage.com',
  bucketReadable: true,
  policyResource: 'com.cloudflare.edge.r2.bucket.' + ACCOUNT + '_default_reports',
  permissionGroups: [
    {
      permission: 'read',
      name: 'Workers R2 Storage Bucket Item Read',
      groupId: '1'.repeat(32),
      state: 'available',
    },
  ],
};

const key = (revoked = false): R2AccessKeySummary => ({
  id: 'key-1',
  label: 'fixture key',
  account: 'default',
  accountId: ACCOUNT,
  bucket: 'reports',
  jurisdiction: 'default',
  permission: 'read',
  expiresAt: '2027-01-01T00:00:00.000Z',
  createdAt: NOW,
  revokedAt: revoked ? '2026-12-16T01:00:00.000Z' : null,
  accessKeyId: '3'.repeat(32),
  endpoint: 'https://' + ACCOUNT + '.r2.cloudflarestorage.com',
  region: 'auto',
  issuer: 'cloudflare',
  scope: { accountId: ACCOUNT, bucket: 'reports', jurisdiction: 'default', permission: 'read' },
  keyVersion: 1,
  state: revoked ? 'revoked' : 'active',
});

const issued: R2AccessKeyIssued = {
  key: key(),
  credentials: {
    type: 'r2',
    accountId: ACCOUNT,
    bucket: 'reports',
    endpoint: 'https://' + ACCOUNT + '.r2.cloudflarestorage.com',
    accessKeyId: '3'.repeat(32),
    secretAccessKey: 'e'.repeat(64),
    region: 'auto',
  },
};

type Recorded = {
  actions: { product: string; body: unknown }[];
  keys: unknown[];
  rotations: string[];
  revokes: string[];
  /** The next R2 revoke answers a provider failure, then succeeds. */
  revokeFails: boolean;
  /** The KV product fails until the test clears this before a Retry. */
  kvFails: boolean;
};

/** Mocks every endpoint the Cloudflare product workspace reads. */
async function mock(page: Page): Promise<Recorded> {
  const recorded: Recorded = {
    actions: [],
    keys: [],
    rotations: [],
    revokes: [],
    revokeFails: false,
    kvFails: true,
  };
  let revoked = false;
  await page.route('**/providers*', (route) =>
    isApiRequest(route.request(), '/providers')
      ? json(route, [
          { name: 'cloudflare', capabilities: ['storage', 'database', 'cache'], configured: true },
        ])
      : route.continue(),
  );
  await page.route('**/quotas*', (route) =>
    isApiRequest(route.request(), '/quotas') ? json(route, []) : route.continue(),
  );
  await page.route('**/settings', (route) =>
    isApiRequest(route.request(), '/settings') ? json(route, baseSettings) : route.continue(),
  );
  await page.route('**/adapter-surfaces*', (route) =>
    isApiRequest(route.request(), '/adapter-surfaces') ? json(route, surfaces) : route.continue(),
  );
  await page.route('**/credential-verifications*', (route) =>
    isApiRequest(route.request(), '/credential-verifications')
      ? json(route, verifications)
      : route.continue(),
  );
  await page.route('**/cloudflare/products**', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (!path.startsWith('/cloudflare/products')) return route.continue();
    if (method === 'GET' && path === '/cloudflare/products') return json(route, catalog);
    if (method === 'GET' && path === '/cloudflare/products/inventory')
      return json(route, recorded.kvFails ? inventory() : retriedInventory());
    if (method === 'GET' && path === '/cloudflare/products/inventory/r2')
      return json(route, r2NextPage);
    if (method === 'GET' && path === '/cloudflare/products/r2/policy') return json(route, policy);
    if (path === '/cloudflare/products/r2/keys' && method === 'GET')
      return json(route, [key(revoked)]);
    if (path === '/cloudflare/products/r2/keys' && method === 'POST') {
      recorded.keys.push(request.postDataJSON());
      return json(route, issued);
    }
    if (method === 'POST' && /\/cloudflare\/products\/r2\/keys\/[^/]+\/rotate$/u.test(path)) {
      const id = path.split('/').at(-2)!;
      recorded.rotations.push(id);
      return json(route, {
        ...issued,
        key: { ...issued.key, id: 'key-2', keyVersion: 2, rotatedFrom: id },
      });
    }
    if (method === 'DELETE' && /\/cloudflare\/products\/r2\/keys\/[^/]+$/u.test(path)) {
      recorded.revokes.push(path.split('/').at(-1)!);
      if (recorded.revokeFails) {
        recorded.revokeFails = false;
        return json(
          route,
          { message: 'Cloudflare did not confirm the revoke. The key stays listed for a retry.' },
          502,
        );
      }
      revoked = true;
      return json(route, key(true));
    }
    const detail = path.match(/^\/cloudflare\/products\/([^/]+)\/resources\/([^/]+)$/u);
    if (method === 'GET' && detail) {
      if (detail[1] === 'r2')
        return json(route, {
          product: 'r2',
          id: detail[2],
          name: detail[2],
          consoleUrl: 'https://dash.cloudflare.com/' + ACCOUNT + '/r2/default/buckets/' + detail[2],
          sections: [
            { label: 'Bucket properties', status: 'available', data: { name: detail[2] } },
            { label: 'CORS', status: 'unavailable' },
          ],
        });
      return json(route, {
        product: detail[1],
        id: detail[2],
        name: detail[2],
        sections: [{ label: 'Database', status: 'available', data: { uuid: detail[2] } }],
      });
    }
    const action = path.match(/^\/cloudflare\/products\/([^/]+)\/actions$/u);
    if (method === 'POST' && action) {
      const body = request.postDataJSON() as { action: string };
      recorded.actions.push({ product: action[1]!, body });
      return json(route, {
        product: action[1],
        action: body.action,
        detail: { uuid: 'db-new', name: 'new-db' },
      });
    }
    return json(route, { message: 'not mocked ' + method + ' ' + path }, 404);
  });
  return recorded;
}

test('products tab lists each product, shows the partial result and pages R2', async ({ page }) => {
  await mock(page);
  await page.goto('/connections/cloudflare?tab=products');
  const summary = page.getByRole('region', { name: 'Cloudflare products inventory' });
  await expect(summary).toContainText('2/3 products answered');
  await expect(summary).toContainText('2 resources');
  await expect(summary.getByText('Partial result')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Some products failed' })).toContainText(
    'Workers KV: KV read was denied',
  );

  const r2 = page.getByRole('region', { name: 'R2 inventory' });
  await expect(r2.getByText('reports', { exact: true })).toBeVisible();
  await r2.getByRole('button', { name: 'Load more R2' }).click();
  await expect(r2.getByText('backups', { exact: true })).toBeVisible();
  await expect(r2.getByRole('button', { name: 'Load more R2' })).toHaveCount(0);
});

test('a failed product keeps the others usable and retries on its own', async ({ page }) => {
  const recorded = await mock(page);
  await page.goto('/connections/cloudflare?tab=products');
  await page.getByRole('tab', { name: 'Workers KV' }).click();
  const kv = page.getByRole('region', { name: 'Workers KV inventory' });
  await expect(kv.getByRole('alert')).toContainText('This product failed; the others are intact.');
  await expect(kv.getByRole('alert')).toContainText('KV read was denied');
  recorded.kvFails = false;
  await kv.getByRole('button', { name: 'Retry' }).click();
  await expect(kv.getByText('namespace-1', { exact: true })).toBeVisible();
  await expect(kv.getByRole('alert')).toHaveCount(0);
});

test('R2 detail shows available sections next to unavailable ones', async ({ page }) => {
  await mock(page);
  await page.goto('/connections/cloudflare?tab=products');
  await page.getByRole('button', { name: 'Open details for reports' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('heading', { name: 'R2 · reports' })).toBeVisible();
  await expect(sheet.getByText('Bucket properties', { exact: true })).toBeVisible();
  await expect(sheet.getByText('CORS', { exact: true })).toBeVisible();
  await expect(sheet.getByText('unavailable', { exact: true })).toBeVisible();
  await expect(sheet.getByRole('link', { name: 'Open in the Cloudflare dashboard' })).toBeVisible();
});

test('R2 looks up a policy, issues and rotates a key, then revokes it behind a confirmation', async ({
  page,
}) => {
  const recorded = await mock(page);
  await page.goto('/connections/cloudflare?tab=products');

  const policySection = page.getByRole('region', { name: 'R2 bucket policy' });
  await policySection.getByLabel('Bucket').fill('reports');
  await policySection.getByRole('button', { name: 'Look up' }).click();
  await expect(policySection).toContainText('Policy resource');
  await expect(policySection).toContainText('com.cloudflare.edge.r2.bucket.');
  await expect(policySection.getByText('read: available')).toBeVisible();

  await page
    .getByRole('region', { name: 'R2 access keys' })
    .getByRole('button', { name: 'Issue key' })
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Bucket').fill('reports');
  await dialog.getByRole('button', { name: 'Issue R2 key' }).click();
  const issuedRegion = page.getByRole('region', { name: 'Issued R2 key secret' });
  await expect(issuedRegion).toContainText('Copy this secret now');
  await expect(issuedRegion).toContainText('e'.repeat(64));
  expect(recorded.keys).toEqual([
    expect.objectContaining({ bucket: 'reports', jurisdiction: 'default', permission: 'read' }),
  ]);

  const keys = page.getByRole('region', { name: 'R2 access keys' });
  await keys.getByRole('button', { name: 'Rotate' }).click();
  expect(recorded.rotations).toEqual(['key-1']);
  await expect(page.getByRole('region', { name: 'Issued R2 key secret' })).toContainText(
    'Copy this secret now',
  );

  await keys.getByRole('button', { name: 'Revoke' }).click();
  expect(recorded.revokes).toEqual([]);
  const confirm = page.getByRole('dialog');
  await expect(confirm.getByRole('heading', { name: 'Revoke this R2 key?' })).toBeVisible();
  await confirm.getByRole('button', { name: 'Revoke key' }).click();
  expect(recorded.revokes).toEqual(['key-1']);
  await expect(keys.getByText('revoked')).toBeVisible();
  await expect(keys.getByRole('button', { name: 'Revoke' })).toBeDisabled();
});

test('an unconfirmed R2 revoke keeps the key and retries from the dialog', async ({ page }) => {
  const recorded = await mock(page);
  recorded.revokeFails = true;
  await page.goto('/connections/cloudflare?tab=products');
  const keys = page.getByRole('region', { name: 'R2 access keys' });
  await keys.getByRole('button', { name: 'Revoke' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Revoke key' }).click();
  await expect(dialog.getByText('Cloudflare did not confirm the revoke')).toBeVisible();
  await dialog.getByRole('button', { name: 'Revoke key' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(keys.getByText('revoked')).toBeVisible();
});

test('the new-bucket path is shown disabled with the catalog reason', async ({ page }) => {
  await mock(page);
  await page.goto('/connections/cloudflare?tab=products');
  const paths = page.getByRole('region', { name: 'R2 issuance paths' });
  const newBucket = paths.locator('li').filter({ hasText: 'new-bucket' });
  await expect(newBucket).toContainText('This provisioning path needs measured R2 allowance.');
  await expect(newBucket.getByText('disabled')).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'R2 bucket provisioning' }).getByRole('button', {
      name: 'Create bucket and key',
    }),
  ).toBeDisabled();
});

test('KV opens a namespace detail and creates one through its own action dialog', async ({
  page,
}) => {
  const recorded = await mock(page);
  recorded.kvFails = false;
  await page.goto('/connections/cloudflare?tab=products');
  await page.getByRole('tab', { name: 'Workers KV' }).click();
  const kv = page.getByRole('region', { name: 'Workers KV inventory' });
  await expect(kv.getByText('namespace-1', { exact: true })).toBeVisible();

  await kv.getByRole('button', { name: 'Open details for namespace-1' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('heading', { name: 'Workers KV · kv-1' })).toBeVisible();
  await expect(sheet.getByText('Database', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);

  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'kv · create' })).toBeVisible();
  await dialog.getByLabel('Namespace title').fill('cache');
  await dialog.getByRole('button', { name: 'Run action' }).click();
  expect(recorded.actions).toEqual([
    { product: 'kv', body: { action: 'create', input: { title: 'cache' } } },
  ]);
  await expect(dialog.locator('pre')).toContainText('"uuid": "db-new"');
});

test('D1 opens a database detail and creates one through its own action dialog', async ({
  page,
}) => {
  const recorded = await mock(page);
  await page.goto('/connections/cloudflare?tab=products');
  await page.getByRole('tab', { name: 'D1' }).click();
  const d1 = page.getByRole('region', { name: 'D1 inventory' });
  await d1.getByRole('button', { name: 'Open details for db-1' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('heading', { name: 'D1 · db-1' })).toBeVisible();
  await expect(sheet.getByText('Database', { exact: true })).toBeVisible();
  await expect(sheet.getByText('available', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'd1 · create' })).toBeVisible();
  await dialog.getByLabel('Database name').fill('new-db');
  await dialog.getByRole('button', { name: 'Run action' }).click();
  expect(recorded.actions).toEqual([
    { product: 'd1', body: { action: 'create', input: { name: 'new-db' } } },
  ]);
  await expect(dialog.locator('pre')).toContainText('"uuid": "db-new"');
});
