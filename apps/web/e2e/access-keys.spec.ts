import { expect, test, type Route } from '@playwright/test';
import type {
  AccessKeyIssued,
  AccessKeySummary,
  ControlFlow,
  FlowDefinition,
  FlowRun,
} from '@ostia/contracts';

const expiry = '2099-01-01T09:00';
const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
};
const r2: FlowDefinition = {
  id: 'cloudflare.r2.single-native',
  label: 'Cloudflare R2 · Native',
  template: 'r2',
  provider: 'cloudflare',
  capability: 'storage',
  service: 'r2',
  mode: 'single-account',
  issuer: 'provider',
  credential: 'direct',
  input: [],
  permissions: ['read', 'read-write'],
  status: 'enabled',
  paths: {
    'existing-bucket': { status: 'enabled' },
    'new-bucket': { status: 'disabled', reason: 'Quota evidence required' },
  },
};
const search: FlowDefinition = {
  id: 'firecrawl.search.balanced-control',
  label: 'Web Search · Balancer',
  template: 'search',
  provider: 'firecrawl',
  capability: 'search',
  service: 'search',
  mode: 'balanced',
  issuer: 'control',
  credential: 'direct',
  input: [],
  permissions: [],
  status: 'enabled',
  paths: {},
  endpoint: '/gateway/search',
};
const currentKey: AccessKeySummary = {
  id: 'fixture-r2',
  label: 'Media worker',
  type: 'r2',
  account: 'media',
  bucket: 'media-bucket',
  jurisdiction: 'default',
  permission: 'read',
  catalogId: r2.id,
  flowId: 'fixture-flow',
  policy: { status: 'enabled' },
  flowLabel: r2.label,
  service: { provider: 'cloudflare', capability: 'storage', name: 'r2' },
  connection: {
    type: 'r2',
    endpoint: 'https://r2.example.test',
    accountId: 'fixture-account',
    accessKeyId: 'fixture-access-id',
    region: 'auto',
  },
  createdAt: '2026-12-15T01:00:00Z',
  expiresAt: '2099-01-01T09:00:00Z',
  revokedAt: null,
};
const receipt: AccessKeyIssued = {
  key: currentKey,
  runId: 'fixture-run',
  credentials: {
    type: 'r2',
    endpoint: 'https://r2.example.test',
    accountId: 'fixture-account',
    bucket: currentKey.bucket,
    accessKeyId: 'fixture-access-id',
    secretAccessKey: 'fixture-one-time-secret',
    region: 'auto',
  },
};

const flow: ControlFlow = {
  id: 'fixture-flow',
  label: 'Media bucket Flow',
  createdAt: currentKey.createdAt,
  template: 'r2',
  catalogId: r2.id,
  flowLabel: r2.label,
  policy: { status: 'enabled' },
  scope: {
    provider: 'cloudflare',
    account: currentKey.account,
    accountId: 'stable-media',
    providerAccountId: 'fixture-account',
    bucket: currentKey.bucket,
    jurisdiction: currentKey.jurisdiction,
  },
};

function json(route: Route, value: unknown, status = 200) {
  if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
  return route.fulfill({ json: value, status, headers: cors });
}

test('selects a Flow, issues its reviewed scope, and leaves secrets out of the inventory', async ({
  page,
}) => {
  let issued = false;
  let submitted: unknown;
  await page.route('**/flows/catalog?view=all', (route) =>
    json(route, {
      revision: 2,
      flows: [
        r2,
        { ...search, status: 'disabled', reason: 'Temporarily disabled' },
        {
          ...r2,
          id: 'cloudflare.d1.single-native',
          label: 'Cloudflare D1 database',
          template: undefined,
          status: 'disabled',
          reason: 'D1 issuance unavailable',
        },
        {
          ...r2,
          id: 'mcp.remote-oauth',
          label: 'Remote MCP',
          provider: undefined,
          template: undefined,
          issuer: 'control',
          credential: 'oauth-grant',
        },
      ],
    }),
  );
  await page.route('**/flows', (route) => json(route, issued ? [flow] : []));
  await page.route('**/access-keys/issuance?**', (route) =>
    json(route, { definition: r2, accounts: [{ account: 'media', id: 'stable-media' }] }),
  );
  await page.route('**/inventory?**', (route) => json(route, { resources: [] }));
  await page.route('**/access-keys', (route) => {
    if (route.request().method() === 'POST') {
      submitted = route.request().postDataJSON();
      issued = true;
      return json(route, receipt, 201);
    }
    return json(route, issued ? [currentKey] : []);
  });
  await page.goto('/api-keys/manage');
  await expect(page.getByText('No API keys yet')).toBeVisible();
  await page.getByRole('link', { name: 'Create API key', exact: true }).click();
  await expect(page).toHaveURL(/\/api-keys\/new$/);
  await expect(page.getByRole('table').getByText('Temporarily disabled')).toBeVisible();
  await expect(page.getByRole('row', { name: /Cloudflare D1 database/ })).toContainText(
    'D1 issuance unavailable',
  );
  await expect(page.getByRole('link', { name: 'Open MCP Access' })).toHaveAttribute(
    'href',
    '/mcp-access',
  );
  await page.getByRole('searchbox', { name: 'Search Flows' }).fill('D1');
  await expect(page.getByRole('row', { name: /Cloudflare D1 database/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /Cloudflare R2/ })).toHaveCount(0);
  await page.getByRole('searchbox', { name: 'Search Flows' }).clear();
  await page.getByRole('link', { name: /Select Flow Cloudflare R2/ }).click();
  const form = page.getByRole('main').locator('form');
  await form.getByLabel('Bucket name').fill('media-bucket');
  await form.getByLabel('Key label').fill('Media worker');
  await expect(form.getByRole('button', { name: 'Issue access key' })).toBeDisabled();
  await form.getByRole('button', { name: '24 hours' }).click();
  await expect(form.getByLabel('Expiration (local time)')).not.toHaveValue('');
  await expect(form.getByRole('button', { name: 'Issue access key' })).toBeEnabled();
  await form.getByLabel('Expiration (local time)').fill(expiry);
  await expect(form.getByText('media-bucket · default')).toBeVisible();
  await expect(form.getByText('Expires', { exact: true })).toBeVisible();
  await expect(form.getByText('Create a bucket and issue a key')).toHaveCount(0);
  await form.getByRole('button', { name: 'Issue access key' }).click();
  await expect(page.getByText('fixture-one-time-secret')).toBeVisible();
  expect(submitted).toMatchObject({
    catalogId: r2.id,
    permission: 'read',
    scope: { accountId: 'stable-media', path: 'existing-bucket', bucket: 'media-bucket' },
  });
  expect(submitted).not.toHaveProperty('type');
  await expect(page.getByRole('link', { name: 'View issuance Run' })).toHaveAttribute(
    'href',
    '/api-keys/manage?flow=fixture-flow&run=fixture-run',
  );
  await page.getByRole('link', { name: 'Done' }).click();
  await expect(page.getByRole('table')).toContainText('Media worker');
  await expect(page.getByRole('link', { name: /Media bucket Flow/ })).toBeVisible();
  await page.getByRole('button', { name: 'Manage Media worker' }).click();
  const details = page.getByRole('dialog');
  await expect(details).toContainText('https://r2.example.test');
  await expect(details).toContainText('fixture-access-id');
  await expect(details).toContainText('media-bucket');
  await expect(details.getByRole('link', { name: 'View Flow and Runs' })).toHaveAttribute(
    'href',
    '/api-keys/manage?flow=fixture-flow',
  );
  await expect(page.getByText('fixture-one-time-secret')).toHaveCount(0);
});

test('preserves the rotation receipt if reloading issued keys fails', async ({ page }) => {
  let rotated = false;
  await page.route('**/flows', (route) => json(route, []));
  await page.route('**/access-keys', (route) =>
    rotated ? json(route, { message: 'Key list is unavailable' }, 503) : json(route, [currentKey]),
  );
  await page.route('**/access-keys/fixture-r2/rotate', (route) => {
    if (route.request().method() === 'POST') rotated = true;
    return json(
      route,
      { ...receipt, rotation: { previousKeyId: currentKey.id, previousKeyRevoked: true } },
      201,
    );
  });
  await page.goto('/api-keys/manage');
  await page.getByRole('button', { name: 'Manage Media worker' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Rotate key' }).click();
  await dialog.getByLabel('New expiration (local time)').fill(expiry);
  await dialog.getByRole('button', { name: 'Rotate key' }).click();
  await expect(dialog.getByText('fixture-one-time-secret')).toBeVisible();
  await expect(page.getByText('Key list is unavailable')).toBeVisible();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('fixture-one-time-secret')).toHaveCount(0);
});

test('redirects old API Keys and Flow links to the matching nested pages', async ({ page }) => {
  await page.route('**/flows', (route) =>
    route.request().isNavigationRequest() ? route.continue() : json(route, [flow]),
  );
  await page.route('**/flows/fixture-flow', (route) => json(route, flow));
  await page.route('**/flows/fixture-flow/runs', (route) =>
    json(route, [
      {
        id: 'fixture-run',
        flow: flow.id,
        kind: 'key-issuance',
        status: 'completed',
        createdAt: currentKey.createdAt,
        revision: `${r2.id}@2`,
        request: { name: currentKey.bucket, operation: 'act', capability: 'storage' },
        steps: [],
      } satisfies Partial<FlowRun>,
    ]),
  );
  await page.route('**/access-keys', (route) =>
    route.request().isNavigationRequest() ? route.continue() : json(route, [currentKey]),
  );
  await page.route('**/access-keys/issuance?**', (route) =>
    json(route, { definition: r2, accounts: [{ account: 'media', id: 'stable-media' }] }),
  );
  await page.route('**/inventory?**', (route) => json(route, { resources: [] }));
  await page.goto('/api-keys');
  await expect(page).toHaveURL(/\/api-keys\/manage$/);
  await page.goto('/flows?flow=fixture-flow&run=fixture-run');
  await expect(page).toHaveURL(/\/api-keys\/manage\?flow=fixture-flow&run=fixture-run$/);
  await expect(page.getByRole('heading', { name: 'Media bucket Flow' })).toBeVisible();
  await expect(page.getByText(/Run fixture-run/)).toBeVisible();
  await page.goto(`/api-keys?catalog=${r2.id}&account=media&bucket=media-bucket&jurisdiction=eu`);
  await expect(page).toHaveURL(
    /\/api-keys\/new\?catalog=.+&account=media&bucket=media-bucket&jurisdiction=eu$/,
  );
  await expect(page.getByLabel('Bucket name')).toHaveValue('media-bucket');
});

test('shows Cloudflare accounts with failed R2 reads under Unavailable', async ({ page }) => {
  await page.route('**/access-keys/issuance?**', (route) =>
    json(route, {
      definition: r2,
      accounts: [
        { account: 'media', id: 'stable-media' },
        { account: 'blocked', id: 'stable-blocked' },
      ],
    }),
  );
  await page.route('**/credential-verifications', (route) =>
    json(route, [
      {
        provider: 'cloudflare',
        capability: 'storage',
        account: 'blocked',
        history: [
          {
            id: 'failed-read',
            state: 'rejected',
            message: 'Cloudflare rejected the R2 inventory request.',
            checkedAt: '2026-12-15T00:00:00Z',
            current: true,
          },
        ],
      },
    ]),
  );
  await page.goto(`/api-keys/new?catalog=${r2.id}`);
  const unavailable = page.getByRole('region', { name: 'Unavailable', exact: true });
  await expect(unavailable.getByRole('link', { name: 'blocked' })).toBeVisible();
  await expect(unavailable).toContainText('Cloudflare rejected the R2 inventory request.');
  await expect(unavailable).not.toContainText('media');
});
