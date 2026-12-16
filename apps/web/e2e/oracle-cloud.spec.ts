import { expect, test, type Page } from '@playwright/test';
import type { AdapterSurface, InventoryReport } from '@ostia/contracts';
import { settings } from './services.fixtures';

const provider = 'oracle-cloud';
const account = 'qa-compartment';
const inventory = `/inventory?provider=${provider}&account=${account}`;
const connections = `/connections/providers/${provider}`;
const surfaces: AdapterSurface[] = [
  {
    provider,
    account,
    capability: 'storage',
    configured: true,
    inventory: 'remote',
    act: false,
    provisionKinds: [{ kind: 'object-storage-bucket', inventoryKind: 'object-storage-bucket' }],
  },
  {
    provider,
    account,
    capability: 'monitoring',
    configured: true,
    inventory: 'remote',
    act: false,
    provisionKinds: [],
  },
  {
    provider,
    account,
    capability: 'compute',
    configured: true,
    inventory: 'remote',
    act: false,
    provisionKinds: [],
  },
];

async function oracleInventory(page: Page, report: InventoryReport, isUnavailable = () => false) {
  const requests: URL[] = [];
  const headers = { 'access-control-allow-origin': '*' };
  await page.route('**/adapter-surfaces', (route) => route.fulfill({ json: surfaces, headers }));
  await page.route('**/inventory?*', (route) => {
    if (route.request().resourceType() !== 'fetch') return route.continue();
    requests.push(new URL(route.request().url()));
    if (isUnavailable()) {
      return route.fulfill({
        status: 502,
        json: { message: 'Provider inventory unavailable' },
        headers,
      });
    }
    return route.fulfill({ json: report, headers });
  });
  return requests;
}

test('OCI storage volume filters and details keep the account scope', async ({ page }) => {
  const requests = await oracleInventory(page, {
    headroom: 'unknown',
    resources: [
      { id: 'qa-bucket', name: 'QA Bucket', kind: 'object-storage-bucket' },
      { id: 'ocid1.volume.oc1..fixture', name: 'QA Data Volume', kind: 'volume' },
      {
        id: 'ocid1.bootvolume.oc1..fixture',
        name: 'QA Boot Volume',
        kind: 'boot-volume',
        metadata: { Status: 'AVAILABLE', 'Size (GB)': 50 },
      },
    ],
  });
  await page.goto(`${inventory}&capability=storage`);
  await expect(page.getByText('Provider allowance unknown')).toBeVisible();
  await page.getByRole('combobox', { name: 'Resource type' }).click();
  await page.getByRole('option', { name: 'boot volume', exact: true }).click();
  await expect(page.getByRole('link', { name: /QA Data Volume/ })).toHaveCount(0);
  await page.getByRole('link', { name: /QA Boot Volume/ }).click();
  const detail = page.getByRole('dialog', { name: 'QA Boot Volume' });
  await expect(detail.getByText('Size (GB)', { exact: true })).toBeVisible();
  await expect(detail.getByText('50', { exact: true })).toBeVisible();
  await expect(detail.getByRole('link', { name: 'Review destroy' })).toHaveCount(0);
  await expect(detail.getByRole('link', { name: 'View quota' })).toHaveAttribute(
    'href',
    `/analytics/quotas?provider=${provider}&account=${account}&capability=storage`,
  );
  expect(requests[0]?.searchParams.get('account')).toBe(account);
  expect(requests[0]?.searchParams.get('capability')).toBe('storage');
});

test('OCI monitoring can filter billing rows while allowance stays unknown', async ({ page }) => {
  await oracleInventory(page, {
    headroom: 'unknown',
    resources: [
      { id: 'qa-log-group', name: 'QA Logs', kind: 'log-group' },
      { id: 'qa-cost', name: 'Object Storage Standard Storage 2026-12-01 0 USD', kind: 'cost' },
    ],
  });
  await page.goto(`${inventory}&capability=monitoring`);
  await page.getByRole('combobox', { name: 'Resource type' }).click();
  await page.getByRole('option', { name: 'Billing cost' }).click();
  await expect(page.getByRole('link', { name: /Object Storage Standard Storage/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /QA Logs/ })).toHaveCount(0);
  await expect(page.getByText('Provider allowance unknown')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Create resource' })).toHaveCount(0);
});

test('an OCI partial response preserves available resources with a warning', async ({ page }) => {
  await oracleInventory(page, {
    headroom: 'unknown',
    resources: [{ id: 'qa-bucket', name: 'QA Bucket', kind: 'object-storage-bucket' }],
    warnings: ['Could not read OCI boot volumes. Check access or try again.'],
  });
  await page.goto(`${inventory}&capability=storage`);
  await expect(page.getByText('Partial inventory', { exact: true })).toBeVisible();
  await expect(
    page.getByText('Could not read OCI boot volumes. Check access or try again.'),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: /QA Bucket/ })).toBeVisible();
});

test('an empty OCI inventory reports a successful empty scope', async ({ page }) => {
  await oracleInventory(page, { headroom: 'unknown', resources: [] });
  await page.goto(`${inventory}&capability=compute`);
  await expect(page.getByText('No resources returned', { exact: true })).toBeVisible();
  await expect(page.getByText('Provider allowance unknown')).toBeVisible();
  await expect(page.getByText('Could not read resources', { exact: true })).toHaveCount(0);
});

test('an OCI inventory error can be retried without losing the selected scope', async ({
  page,
}) => {
  let unavailable = true;
  const requests = await oracleInventory(
    page,
    { headroom: 'unknown', resources: [] },
    () => unavailable,
  );
  await page.goto(`${inventory}&capability=compute`);
  await expect(page.getByText('Could not read resources', { exact: true })).toBeVisible();
  await expect(page.getByText('No resources returned', { exact: true })).toHaveCount(0);
  const failedRequests = requests.length;
  unavailable = false;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('No resources returned', { exact: true })).toBeVisible();
  expect(requests.length).toBeGreaterThan(failedRequests);
  expect(requests.every((url) => url.searchParams.get('account') === account)).toBe(true);
});

test('OCI Connect stays available and discovers account scope in place', async ({ page }) => {
  const headers = { 'access-control-allow-origin': '*' };
  const tenancy = 'ocid1.tenancy.oc1..fixture';
  const child = 'ocid1.compartment.oc1..fixture';
  const accounts = [{ provider, account, email: null, note: null }];
  await page.route('**/providers', (route) =>
    route.fulfill({
      json: [{ name: provider, configured: true, capabilities: ['storage'] }],
      headers,
    }),
  );
  await page.route('**/settings', (route) =>
    route.fulfill({
      json: { ...settings, credentials: { ...settings.credentials, accounts, fields: [] } },
      headers,
    }),
  );
  await page.route('**/adapter-surfaces', (route) => route.fulfill({ json: surfaces, headers }));
  await page.route('**/credential-verifications', (route) => route.fulfill({ json: [], headers }));
  await page.route('**/quotas', (route) => route.fulfill({ json: [], headers }));
  await page.route('**/settings/oracle-cloud-connection/discover', (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      oracleOcid: tenancy,
      oracleRegion: 'ap-singapore-1',
    });
    return route.fulfill({
      json: {
        regions: [{ name: 'ap-singapore-1', home: true }],
        compartments: [{ id: child, name: 'Applications' }],
        warnings: [],
      },
      headers,
    });
  });
  await page.route('**/settings/oracle-cloud-connection', (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      account: 'apps',
      oracleCompartmentId: child,
    });
    const entry = { provider, account: 'apps', email: null, note: null };
    accounts.push(entry);
    return route.fulfill({ json: entry, headers });
  });
  await page.route('**/settings/oracle-cloud-connection?account=apps', (route) =>
    route.fulfill({
      json: { defaults: { tenancy, compartment: child, region: 'ap-singapore-1' } },
      headers,
    }),
  );
  await page.goto(connections);
  await page.getByRole('button', { name: 'Connect account', exact: true }).click();
  await page.getByLabel('Account label').fill('apps');
  await page.getByLabel('Tenancy OCID').fill(tenancy);
  await page.getByLabel('User OCID').fill('ocid1.user.oc1..fixture');
  await page.getByLabel('API key fingerprint').fill(`${'aa:'.repeat(15)}aa`);
  await page.getByLabel('Region ID').fill('ap-singapore-1');
  await page.getByLabel('OCI private key (PEM)').fill('mock private key');
  await page.getByRole('button', { name: 'Discover regions and compartments' }).click();
  await page.getByRole('combobox', { name: 'Accessible compartments' }).click();
  await page.getByRole('option', { name: /Applications/ }).click();
  await page.getByRole('button', { name: 'Connect account', exact: true }).click();
  await expect(page).toHaveURL(/account=apps/u);
  await expect(page.getByLabel('Default compartment OCID')).toHaveValue(child);
});

test('OCI Notifications discovers a topic, verifies read access and publishes explicitly', async ({
  page,
}) => {
  const headers = { 'access-control-allow-origin': '*' };
  const capability = 'notifications' as const;
  const address = { provider, account, capability } as const;
  const topic = 'ocid1.onstopic.oc1.ap-singapore-1.fixture';
  const scope = {
    tenancy: 'ocid1.tenancy.oc1..fixture',
    region: 'ap-singapore-1',
    compartment: 'ocid1.compartment.oc1..child',
  };
  let saved = false;
  let verified = false;
  let publishStatus: 'unknown-quota' | 'exhausted' | 'selected' = 'unknown-quota';
  const verification = {
    state: 'verified',
    message: 'The provider accepted the read-only inventory request.',
    checkedAt: '2026-12-15T08:00:00Z',
  };
  await page.route('**/providers', (route) =>
    route.fulfill({
      json: [{ name: provider, configured: true, capabilities: [capability] }],
      headers,
    }),
  );
  await page.route('**/settings', (route) =>
    route.fulfill({
      json: {
        ...settings,
        credentials: {
          ...settings.credentials,
          accounts: [{ provider, account, email: null, note: null }],
          fields: [
            {
              ...address,
              field: 'oracleRegion',
              configured: true,
              source: 'file',
              oracleScope: { ...scope, ...(saved && { topicId: topic }) },
            },
            {
              ...address,
              field: 'oracleOnsTopicId',
              configured: saved,
              required: true,
              source: saved ? 'file' : 'missing',
            },
          ],
        },
      },
      headers,
    }),
  );
  await page.route('**/adapter-surfaces', (route) =>
    route.fulfill({
      json: [{ ...address, configured: saved, inventory: 'remote', act: true, provisionKinds: [] }],
      headers,
    }),
  );
  await page.route('**/credential-verifications', (route) =>
    route.fulfill({
      json: verified
        ? [{ ...address, history: [{ ...verification, id: 'oci-read', current: true }] }]
        : [],
      headers,
    }),
  );
  await page.route('**/credentials-check', (route) => {
    expect(route.request().postDataJSON()).toEqual(address);
    verified = true;
    return route.fulfill({ json: verification, headers });
  });
  await page.route('**/quotas*', (route) => route.fulfill({ json: [], headers }));
  await page.route('**/routing-preview?*', (route) => {
    const query = new URL(route.request().url()).searchParams;
    expect(query.get('account')).toBe(account);
    expect(query.get('operation')).toBe('notify');
    return route.fulfill({
      json: {
        mode: 'request-pin',
        target: provider,
        blockedByAllowance: false,
        candidates: [
          {
            provider,
            account,
            status: publishStatus,
            headroomPercent:
              publishStatus === 'unknown-quota' ? null : publishStatus === 'exhausted' ? 0 : 90,
          },
        ],
      },
      headers,
    });
  });
  await page.route('**/inventory?*', (route) =>
    route.fulfill({
      json: {
        resources: [{ id: topic, name: 'Release updates', kind: 'notification-topic' }],
        headroom: 'unknown',
      },
      headers,
    }),
  );
  await page.route('**/settings/oracle-cloud-connection/topics', (route) => {
    expect(route.request().postDataJSON()).toEqual({ account });
    return route.fulfill({ json: [{ id: topic, name: 'Release updates' }], headers });
  });
  await page.route('**/settings/service-credentials', (route) => {
    expect(route.request().postDataJSON()).toEqual({
      ...address,
      fields: [{ field: 'oracleOnsTopicId', value: topic }],
    });
    saved = true;
    return route.fulfill({ json: [], headers });
  });
  await page.route('**/notify', (route) => {
    expect(route.request().postDataJSON()).toEqual({
      provider,
      account,
      oracleTopicId: topic,
      message: 'Fixture only',
    });
    return route.fulfill({ json: { delivery: 'oci-message-id' }, headers });
  });
  await page.goto(`${connections}?tab=services&account=${account}&capability=notifications`);
  await expect(page.getByRole('button', { name: 'Publish to topic' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Find topics in this compartment' }).click();
  await page.getByRole('combobox', { name: 'Discovered topics' }).click();
  await page.getByRole('option', { name: 'Release updates' }).click();
  await page.getByRole('button', { name: 'Save credentials' }).click();
  await page.getByRole('button', { name: 'Verify access', exact: true }).click();
  await page.getByLabel('Message to topic subscribers').fill('Fixture only');
  const publish = page.getByRole('button', { name: 'Publish to topic' });
  await expect(page.getByText('Publishing requires measured OCI free allowance.')).toBeVisible();
  await expect(publish).toBeDisabled();
  publishStatus = 'exhausted';
  await page.getByRole('button', { name: 'Refresh publish readiness' }).click();
  await expect(page.getByText('The free Notifications allowance is exhausted.')).toBeVisible();
  await expect(publish).toBeDisabled();
  publishStatus = 'selected';
  await page.getByRole('button', { name: 'Refresh publish readiness' }).click();
  await expect(publish).toBeEnabled();
  await publish.click();
  await expect(page.getByText('OCI accepted the message. Message ID oci-message-id')).toBeVisible();
});
