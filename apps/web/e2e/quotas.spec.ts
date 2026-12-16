import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type {
  AdapterSurface,
  QuotaMeasurement,
  QuotaReport,
  QuotaWindow,
} from '@ostia/contracts';

const CORS = { 'access-control-allow-origin': '*' };

function isApiRequest(request: import('@playwright/test').Request, pathname: string) {
  const url = new URL(request.url());
  return (
    url.pathname.endsWith(pathname) &&
    !url.searchParams.has('_rsc') &&
    request.resourceType() !== 'document'
  );
}

const SHOTS = path.resolve(process.cwd(), '../docs/qa/2026-12-15');

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, name) });
}

function surface(
  overrides: Partial<AdapterSurface> & Pick<AdapterSurface, 'provider' | 'capability'>,
): AdapterSurface {
  return {
    account: 'default',
    configured: true,
    inventory: 'remote',
    act: true,
    provisionKinds: [],
    ...overrides,
  };
}

function measurement(
  observedAt: string,
  metrics: {
    metric: string;
    unit: string;
    limit: number;
    used: number;
    window: QuotaWindow;
  }[],
): QuotaMeasurement {
  return {
    source: 'provider-api',
    observedAt,
    expiresAt: '2026-12-16T09:00:00.000Z',
    resetsAt: metrics[0]?.window.endsAt ?? null,
    metrics: metrics.map((metric) => ({
      ...metric,
      remaining: metric.limit - metric.used,
      selfUsed: 0,
    })),
  };
}

function report(
  overrides: Partial<QuotaReport> & Pick<QuotaReport, 'provider' | 'capability'>,
): QuotaReport {
  return {
    account: 'default',
    headroomPercent: 100,
    usage: { limit: 100, used: 0, remaining: 100 },
    headroom: 1,
    unknown: false,
    reason: 'ready',
    configured: true,
    ...overrides,
  };
}

const day = { kind: 'day' as const, endsAt: '2026-12-16T00:00:00.000Z' };
const month = { kind: 'month' as const, endsAt: '2027-01-01T00:00:00.000Z' };

const surfaces: AdapterSurface[] = [
  surface({ provider: 'cloudflare', capability: 'notifications', account: 'default' }),
  surface({ provider: 'cloudflare', capability: 'notifications', account: 'work' }),
  surface({ provider: 'cloudflare', capability: 'search' }),
  surface({ provider: 'neon', capability: 'database' }),
  surface({ provider: 'resend', capability: 'notifications' }),
  surface({ provider: 'aws', capability: 'compute', configured: false }),
];

const reports: QuotaReport[] = [
  report({
    provider: 'cloudflare',
    capability: 'notifications',
    headroomPercent: 100,
    usage: { limit: 100, used: 0, remaining: 100 },
    measurement: measurement('2026-12-15T08:00:00.000Z', [
      { metric: 'requests', unit: 'requests', limit: 100, used: 0, window: day },
    ]),
  }),
  report({
    provider: 'cloudflare',
    capability: 'notifications',
    account: 'work',
    headroomPercent: 10,
    usage: { limit: 1000, used: 900, remaining: 100 },
    measurement: measurement('2026-12-15T08:10:00.000Z', [
      { metric: 'requests', unit: 'requests', limit: 1000, used: 900, window: month },
    ]),
  }),
  report({
    provider: 'cloudflare',
    capability: 'search',
    headroomPercent: 0,
    usage: { limit: 50, used: 50, remaining: 0 },
    headroom: 0,
    reason: 'allowance-exhausted',
    measurement: measurement('2026-12-15T08:20:00.000Z', [
      { metric: 'queries', unit: 'queries', limit: 50, used: 50, window: day },
    ]),
  }),
  report({
    provider: 'neon',
    capability: 'database',
    headroomPercent: null,
    usage: null,
    headroom: 0,
    unknown: true,
    reason: 'collector-not-run',
  }),
  report({
    provider: 'resend',
    capability: 'notifications',
    headroomPercent: 50,
    usage: { limit: 1000, used: 500, remaining: 500 },
    measurement: measurement('2026-12-15T08:30:00.000Z', [
      { metric: 'email-daily', unit: 'emails', limit: 1000, used: 500, window: day },
    ]),
  }),
  report({
    provider: 'aws',
    capability: 'compute',
    headroomPercent: null,
    usage: null,
    headroom: 0,
    unknown: true,
    configured: false,
    reason: 'no-credentials',
  }),
];

async function mock(page: Page) {
  await page.route('**/adapter-surfaces*', (route) =>
    isApiRequest(route.request(), '/adapter-surfaces')
      ? route.fulfill({ json: surfaces, headers: CORS })
      : route.continue(),
  );
  await page.route('**/quotas*', (route) =>
    isApiRequest(route.request(), '/quotas')
      ? route.fulfill({ json: reports, headers: CORS })
      : route.continue(),
  );
}

test.describe('quotas', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('summary and table show available, low, exhausted and unknown', async ({ page }) => {
    await mock(page);
    await page.goto('/analytics/quotas');
    const summary = page.getByRole('region', { name: 'Quota summary' });
    await expect(summary).toContainText(/Available\s*2/);
    await expect(summary).toContainText(/Low\s*1/);
    await expect(summary).toContainText(/Exhausted\s*1/);
    await expect(summary).toContainText(/Unknown\s*2/);
    await expect(
      page.getByRole('link', { name: 'Cloudflare work Notifications history' }),
    ).toBeVisible();
    await expect(page.getByText('Collector not run').first()).toBeVisible();
    await expect(page.getByText('Missing credentials').first()).toBeVisible();
    await expect(page.getByText('No account').first()).toBeVisible();
    await expect(page.getByText('No measurement').first()).toBeVisible();
    await shot(page, 'quotas-after.png');
  });

  test('a status filter narrows the table and stays in the URL', async ({ page }) => {
    await mock(page);
    await page.goto('/analytics/quotas');
    await page.getByLabel('Quota state').click();
    await page.getByRole('option', { name: 'Low' }).click();
    await expect(page).toHaveURL(/status=low/);
    await expect(
      page.getByRole('link', { name: 'Cloudflare work Notifications history' }),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Cloudflare default Notifications history' }),
    ).toHaveCount(0);
  });

  test('a row opens History filtered by provider, account and capability', async ({ page }) => {
    await mock(page);
    await page.goto('/analytics/quotas');
    await page.getByRole('link', { name: 'Cloudflare work Notifications history' }).click();
    await expect(page).toHaveURL(
      /\/analytics\/history\?provider=cloudflare&account=work&capability=notifications/,
    );
  });

  test('legacy routes keep their query', async ({ page }) => {
    await mock(page);
    await page.goto('/quotas?capability=search&provider=cloudflare');
    await expect(page).toHaveURL(/\/analytics\/quotas\?capability=search&provider=cloudflare/);
    await page.goto('/analytics');
    await expect(page).toHaveURL(/\/analytics\/quotas$/);
    await page.goto('/analytics?range=30d&sort=headroom');
    await expect(page).toHaveURL(/\/analytics\/history\?range=30d&sort=headroom/);
  });
});

test.describe('quotas on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the narrow layout is a compact card per row', async ({ page }) => {
    await mock(page);
    await page.goto('/analytics/quotas');
    await expect(
      page.getByRole('link', { name: 'Cloudflare work Notifications history' }).first(),
    ).toBeVisible();
    await expect(page.locator('dt', { hasText: 'Period & reset' }).first()).toBeVisible();
    await shot(page, 'quotas-after-mobile.png');
  });
});
