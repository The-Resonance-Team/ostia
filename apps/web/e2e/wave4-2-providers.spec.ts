import { expect, test, type Page } from '@playwright/test';
import type { FlowDefinition, InventoryReport, QuotaReport } from '@ostia/contracts';
import { settings } from './services.fixtures';

const headers = { 'access-control-allow-origin': '*' };

function isApi(request: import('@playwright/test').Request, pathname: string) {
  const url = new URL(request.url());
  return (
    url.pathname.endsWith(pathname) &&
    !url.searchParams.has('_rsc') &&
    request.resourceType() !== 'document'
  );
}

function field(provider: string, capability: string, name: string) {
  return {
    provider,
    account: 'apps',
    capability,
    field: name,
    configured: false,
    required: true,
    source: 'missing',
  };
}

async function mockProvider(
  page: Page,
  options: {
    provider: string;
    capability: string;
    fields: unknown[];
    flow: FlowDefinition;
    inventory: InventoryReport;
    quotas?: QuotaReport[];
  },
) {
  const accounts = [
    { provider: options.provider, account: 'apps', email: 'ops@example.test', note: null },
  ];
  await page.route('**/providers', (route) =>
    isApi(route.request(), '/providers')
      ? route.fulfill({
          json: [{ name: options.provider, configured: true, capabilities: [options.capability] }],
          headers,
        })
      : route.continue(),
  );
  await page.route('**/settings', (route) =>
    isApi(route.request(), '/settings')
      ? route.fulfill({
          json: {
            ...settings,
            credentials: { ...settings.credentials, accounts, fields: options.fields },
          },
          headers,
        })
      : route.continue(),
  );
  await page.route('**/flows/catalog*', (route) =>
    isApi(route.request(), '/flows/catalog')
      ? route.fulfill({ json: { revision: 2, flows: [options.flow] }, headers })
      : route.continue(),
  );
  await page.route('**/inventory?*', (route) =>
    route.request().resourceType() === 'fetch'
      ? route.fulfill({ json: options.inventory, headers })
      : route.continue(),
  );
  await page.route('**/quotas*', (route) =>
    isApi(route.request(), '/quotas')
      ? route.fulfill({ json: options.quotas ?? [], headers })
      : route.continue(),
  );
  await page.route('**/credential-verifications', (route) =>
    isApi(route.request(), '/credential-verifications')
      ? route.fulfill({ json: [], headers })
      : route.continue(),
  );
}

const firecrawlFlow: FlowDefinition = {
  id: 'firecrawl.search.balanced-control',
  label: 'Web Search · Balancer',
  status: 'enabled',
  issuer: 'control',
  credential: 'direct',
  input: [],
  permissions: [],
  paths: {},
};

const context7Flow: FlowDefinition = {
  id: 'context7.documentation.balanced-control',
  label: 'Documentation Search · Balancer',
  status: 'enabled',
  issuer: 'control',
  credential: 'direct',
  input: [],
  permissions: [],
  paths: {},
};

const resendFlow: FlowDefinition = {
  id: 'resend.email.balanced-control',
  label: 'Email · Balancer',
  status: 'disabled',
  reason: 'Requires verified independent quota pools and equivalent sender grants.',
  issuer: 'control',
  credential: 'direct',
  input: [],
  permissions: [],
  paths: {},
};

function quota(provider: string, capability: string, overrides: Partial<QuotaReport>): QuotaReport {
  return {
    provider: provider as QuotaReport['provider'],
    account: 'apps',
    capability: capability as QuotaReport['capability'],
    headroomPercent: 50,
    usage: null,
    headroom: 0.5,
    unknown: false,
    ...overrides,
  };
}

test('Firecrawl shows its measured credits, conservative pool and grant', async ({ page }) => {
  await mockProvider(page, {
    provider: 'firecrawl',
    capability: 'search',
    fields: [field('firecrawl', 'search', 'firecrawlApiKey')],
    flow: firecrawlFlow,
    inventory: {
      headroom: 75,
      resources: [
        {
          id: 'team',
          kind: 'firecrawl-account',
          name: 'Firecrawl team',
          metadata: { 'Remaining credits': 750 },
        },
      ],
    },
  });
  await page.goto('/connections/firecrawl?account=apps');
  await expect(page.getByText('75% of team credits left')).toBeVisible();
  await expect(page.getByText('Firecrawl team')).toBeVisible();
  await expect(page.getByText('Remaining credits: 750')).toBeVisible();
  await expect(page.getByText('shared', { exact: true })).toBeVisible();
  await expect(page.getByText('enabled', { exact: true })).toBeVisible();
  await expect(page.getByText(/search-web/u)).toBeVisible();
  await expect(page.getByLabel('Firecrawl API key')).toBeVisible();
});

test('Context7 shows its teamspaces, shared ledger and allowance', async ({ page }) => {
  await mockProvider(page, {
    provider: 'context7',
    capability: 'ai',
    fields: [field('context7', 'ai', 'context7ApiKey')],
    flow: context7Flow,
    inventory: {
      headroom: 58,
      resources: [
        {
          id: 'team-personal',
          kind: 'context7-account',
          name: 'Xiro',
          metadata: { Role: 'owner', 'Owner plan': 'free' },
        },
      ],
    },
    quotas: [
      quota('context7', 'ai', {
        headroomPercent: 58,
        measurement: {
          source: 'fixture',
          observedAt: '2026-12-15T00:00:00.000Z',
          expiresAt: '2026-12-15T00:30:00.000Z',
          resetsAt: '2027-01-01T00:00:00.000Z',
          metrics: [
            {
              metric: 'requests',
              unit: 'requests',
              limit: 1_000,
              used: 412,
              remaining: 588,
              selfUsed: 0,
              window: { kind: 'month', endsAt: '2027-01-01T00:00:00.000Z' },
            },
          ],
        },
      }),
    ],
  });
  await page.goto('/connections/context7?account=apps');
  await expect(
    page.getByText('Every credential in Xiro shares one allowance ledger.'),
  ).toBeVisible();
  await expect(page.getByText('58% of monthly requests left')).toBeVisible();
  await expect(page.getByText('Window ends 2027-01-01T00:00:00.000Z')).toBeVisible();
  await expect(page.getByText('Role: owner')).toBeVisible();
  await expect(page.getByLabel('Context7 API key')).toBeVisible();
});

test('Resend shows its domains, measured windows and the disabled balanced Flow', async ({
  page,
}) => {
  await mockProvider(page, {
    provider: 'resend',
    capability: 'notifications',
    fields: [
      field('resend', 'notifications', 'resendApiKey'),
      field('resend', 'notifications', 'resendFrom'),
      field('resend', 'notifications', 'resendTo'),
    ],
    flow: resendFlow,
    inventory: {
      headroom: 'unknown',
      resources: [
        {
          id: 'domain-fixture',
          kind: 'resend-domain',
          name: 'example.test',
          metadata: { Status: 'verified', Region: 'us-east-1' },
        },
      ],
    },
    quotas: [
      quota('resend', 'notifications', {
        headroomPercent: 2,
        measurement: {
          source: 'fixture',
          observedAt: '2026-12-15T00:00:00.000Z',
          expiresAt: '2026-12-15T00:30:00.000Z',
          resetsAt: '2026-12-16T00:00:00.000Z',
          metrics: [
            {
              metric: 'email-daily',
              unit: 'emails',
              limit: 100,
              used: 98,
              remaining: 2,
              selfUsed: 0,
              window: { kind: 'day', endsAt: '2026-12-16T00:00:00.000Z' },
            },
            {
              metric: 'email-monthly',
              unit: 'emails',
              limit: 3_000,
              used: 2_980,
              remaining: 20,
              selfUsed: 0,
              window: { kind: 'month', endsAt: '2027-01-01T00:00:00.000Z' },
            },
          ],
        },
      }),
    ],
  });
  await page.goto('/connections/resend?account=apps');
  await expect(page.getByText('example.test')).toBeVisible();
  await expect(page.getByText('Status: verified')).toBeVisible();
  await expect(page.getByText('2% of the email allowance left')).toBeVisible();
  await expect(
    page.getByText('email-daily: 2 of 100 left · resets 2026-12-16T00:00:00.000Z'),
  ).toBeVisible();
  await expect(
    page.getByText('email-monthly: 20 of 3000 left · resets 2027-01-01T00:00:00.000Z'),
  ).toBeVisible();
  await expect(
    page.getByText('Requires verified independent quota pools and equivalent sender grants.'),
  ).toBeVisible();
  await expect(page.getByLabel('Resend API key')).toBeVisible();
});
