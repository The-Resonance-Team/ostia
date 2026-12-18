import { expect, test, type Page } from '@playwright/test';
import type {
  AdapterSurface,
  AnalyticsReport,
  ControlSettings,
  QuotaReport,
} from '@ostia/contracts';
import { report, row, surfaces as analyticsSurfaces } from './analytics.fixtures';
import { partialReport } from './analytics.reports';

const CORS = { 'access-control-allow-origin': '*' };

function isApiRequest(request: import('@playwright/test').Request, pathname: string) {
  const url = new URL(request.url());
  return (
    url.pathname.endsWith(pathname) &&
    !url.searchParams.has('_rsc') &&
    request.resourceType() !== 'document'
  );
}

type Failure = { status: number; message: string };

/** A request held open until the test has seen the loading state. */
class Gate {
  private resolve!: () => void;
  readonly opened = new Promise<void>((resolve) => {
    this.resolve = resolve;
  });
  release() {
    this.resolve();
  }
}

async function mockAnalytics(
  page: Page,
  answer: { report?: AnalyticsReport; failure?: Failure; hold?: Gate; surfaces?: AdapterSurface[] },
) {
  await page.route('**/adapter-surfaces*', (route) =>
    isApiRequest(route.request(), '/adapter-surfaces')
      ? route.fulfill({ json: answer.surfaces ?? analyticsSurfaces, headers: CORS })
      : route.continue(),
  );
  await page.route('**/analytics*', async (route) => {
    if (!isApiRequest(route.request(), '/analytics')) return route.continue();
    if (answer.hold) await answer.hold.opened;
    if (answer.failure)
      return route.fulfill({
        status: answer.failure.status,
        contentType: 'application/json',
        headers: CORS,
        body: JSON.stringify({ message: answer.failure.message }),
      });
    return route.fulfill({ json: answer.report ?? partialReport(), headers: CORS });
  });
}

test.describe('analytics browser matrix', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('loading: the stored measurements are still being read', async ({ page }) => {
    const gate = new Gate();
    await mockAnalytics(page, { hold: gate });
    await page.goto('/analytics/history');
    await expect(page.locator('[aria-busy="true"]')).toHaveAttribute(
      'aria-label',
      'Loading stored quota measurements',
    );
    gate.release();
  });

  test('empty: no scope matches and the filters can be reset', async ({ page }) => {
    await mockAnalytics(page, { report: report([]) });
    await page.goto('/analytics/history');
    await expect(page.getByText('No scopes match these filters').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reset filters' }).first()).toBeVisible();
  });

  test('partial: measured scopes chart beside unmeasured ones with a reason', async ({ page }) => {
    await mockAnalytics(page, { report: partialReport() });
    await page.goto('/analytics/history');
    await expect(page.getByRole('region', { name: 'Scope summary' })).toContainText('Measured 4/8');
    await expect(page.locator('.recharts-responsive-container')).toBeVisible();
    await expect(page.getByText('Allowance unknown').first()).toBeVisible();
  });

  test('stale: an expired measurement is named, never drawn as zero', async ({ page }) => {
    const stale = row({
      provider: 'resend',
      capability: 'notifications',
      headroomPercent: null,
      status: 'unmeasured',
      reason: 'stale-allowance',
      lastMeasuredAt: '2026-11-20T09:00:00.000Z',
    });
    await mockAnalytics(page, {
      report: report([stale], { chartReason: 'no-data-in-range' }),
    });
    await page.goto('/analytics/history');
    await expect(page.getByText('Measurement stale').first()).toBeVisible();
    await expect(page.getByRole('region', { name: 'Scope summary' })).toContainText('Measured 0/1');
    await expect(page.getByText('No data in range').first()).toBeVisible();
  });

  test('error: a failed read shows the message and a retry', async ({ page }) => {
    await mockAnalytics(page, {
      failure: { status: 500, message: 'PostgreSQL is temporarily unavailable' },
    });
    await page.goto('/analytics/history');
    await expect(
      page.getByRole('alert').filter({ hasText: 'Could not load control data' }),
    ).toContainText('PostgreSQL is temporarily unavailable');
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
  });

  test('disabled: a scope without credentials is blocked, not unmeasured', async ({ page }) => {
    const disabled = row({
      provider: 'supabase',
      capability: 'database',
      configured: false,
      status: 'blocked',
      reason: 'no-credentials',
    });
    await mockAnalytics(page, { report: report([disabled]) });
    await page.goto('/analytics/history');
    await expect(page.getByText('Missing credentials').first()).toBeVisible();
    await expect(page.getByText('Blocked', { exact: true }).first()).toBeVisible();
  });
});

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

function quotaReport(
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

async function mockQuotas(
  page: Page,
  answer: {
    surfaces?: AdapterSurface[];
    reports?: QuotaReport[];
    failure?: Failure;
    hold?: Gate;
  },
) {
  await page.route('**/adapter-surfaces*', (route) =>
    isApiRequest(route.request(), '/adapter-surfaces')
      ? route.fulfill({ json: answer.surfaces ?? [], headers: CORS })
      : route.continue(),
  );
  await page.route('**/quotas*', async (route) => {
    if (!isApiRequest(route.request(), '/quotas')) return route.continue();
    if (answer.hold) await answer.hold.opened;
    if (answer.failure)
      return route.fulfill({
        status: answer.failure.status,
        contentType: 'application/json',
        headers: CORS,
        body: JSON.stringify({ message: answer.failure.message }),
      });
    return route.fulfill({ json: answer.reports ?? [], headers: CORS });
  });
}

test.describe('quotas browser matrix', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('loading: the quota reports are being read', async ({ page }) => {
    const gate = new Gate();
    await mockQuotas(page, { hold: gate });
    await page.goto('/analytics/quotas');
    await expect(page.locator('[aria-busy="true"]')).toHaveAttribute(
      'aria-label',
      'Reading quota reports',
    );
    gate.release();
  });

  test('empty: a configured directory with no report says so', async ({ page }) => {
    await mockQuotas(page, { surfaces: [], reports: [] });
    await page.goto('/analytics/quotas');
    await expect(page.getByText('No quotas match')).toBeVisible();
  });

  test('partial: measured, unmeasured and unconfigured rows stay distinct', async ({ page }) => {
    await mockQuotas(page, {
      surfaces: [
        surface({ provider: 'resend', capability: 'notifications' }),
        surface({ provider: 'neon', capability: 'database' }),
        surface({ provider: 'aws', capability: 'compute', configured: false }),
      ],
      reports: [
        quotaReport({
          provider: 'resend',
          capability: 'notifications',
          headroomPercent: 10,
          usage: { limit: 100, used: 90, remaining: 10 },
        }),
        quotaReport({
          provider: 'neon',
          capability: 'database',
          headroomPercent: null,
          usage: null,
          headroom: 0,
          unknown: true,
          reason: 'collector-not-run',
        }),
        quotaReport({
          provider: 'aws',
          capability: 'compute',
          headroomPercent: null,
          usage: null,
          headroom: 0,
          unknown: true,
          configured: false,
          reason: 'no-credentials',
        }),
      ],
    });
    await page.goto('/analytics/quotas');
    const summary = page.getByRole('region', { name: 'Quota summary' });
    await expect(summary).toContainText(/Low\s*1/);
    await expect(summary).toContainText(/Unknown\s*2/);
    await expect(page.getByText('Collector not run').first()).toBeVisible();
    await expect(page.getByText('Missing credentials').first()).toBeVisible();
  });

  test('stale: an expired allowance is unknown with its reason', async ({ page }) => {
    await mockQuotas(page, {
      surfaces: [surface({ provider: 'upstash', capability: 'cache' })],
      reports: [
        quotaReport({
          provider: 'upstash',
          capability: 'cache',
          headroomPercent: null,
          usage: null,
          headroom: 0,
          unknown: true,
          reason: 'stale-allowance',
        }),
      ],
    });
    await page.goto('/analytics/quotas');
    await expect(page.getByText('Measurement stale').first()).toBeVisible();
    await expect(page.getByText('No measurement').first()).toBeVisible();
  });

  test('error: a failed quota read keeps the page and offers retry', async ({ page }) => {
    await mockQuotas(page, {
      failure: { status: 503, message: 'The quota service is unavailable' },
    });
    await page.goto('/analytics/quotas');
    await expect(
      page.getByRole('alert').filter({ hasText: 'Could not load control data' }),
    ).toContainText('The quota service is unavailable');
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
  });

  test('disabled: every surface unconfigured is No account, never a fake default', async ({
    page,
  }) => {
    await mockQuotas(page, {
      surfaces: [surface({ provider: 'aws', capability: 'compute', configured: false })],
      reports: [],
    });
    await page.goto('/analytics/quotas');
    await expect(page.getByText('No account').first()).toBeVisible();
    await expect(page.getByText('Unknown', { exact: true }).first()).toBeVisible();
  });
});

function settings(overrides: Partial<ControlSettings> = {}): ControlSettings {
  return {
    dataDir: '/var/lib/ostia',
    quotaWindow: { startedAt: '2026-12-01T00:00:00.000Z', resetsAt: '2027-01-01T00:00:00.000Z' },
    quotas: { resend: { notifications: 100 } },
    quotaCacheTtlMs: 60_000,
    apiUrl: 'http://127.0.0.1:3001',
    proxyStatusUrl: 'http://127.0.0.1:3308/proxy/status',
    credentials: { path: 'Credential store', present: true, accounts: [], fields: [] },
    ...overrides,
  };
}

const accountProfile = {
  user: {
    id: 'user-1',
    email: 'operator@example.test',
    displayName: 'Operator',
    createdAt: '2026-12-01T00:00:00.000Z',
  },
  workspaces: [
    { id: 'ws-1', slug: 'alpha', name: 'Alpha', host: 'alpha.ostia.test', role: 'owner' },
  ],
  beta: { plan: 'free-beta', admitted: true, retentionDays: 30, exportTtlSeconds: 86400 },
};

async function mockSettings(
  page: Page,
  answer: { settings?: ControlSettings; failure?: Failure; hold?: Gate } = {},
) {
  // The settings page also mounts the account data card.
  await page.route('**/account*', (route) =>
    isApiRequest(route.request(), '/account')
      ? route.fulfill({ json: accountProfile, headers: CORS })
      : route.continue(),
  );
  await page.route('**/settings*', async (route) => {
    if (!isApiRequest(route.request(), '/settings')) return route.continue();
    if (answer.hold) await answer.hold.opened;
    if (answer.failure)
      return route.fulfill({
        status: answer.failure.status,
        contentType: 'application/json',
        headers: CORS,
        body: JSON.stringify({ message: answer.failure.message }),
      });
    return route.fulfill({ json: answer.settings ?? settings(), headers: CORS });
  });
}

test.describe('settings browser matrix', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('loading: runtime configuration is being read', async ({ page }) => {
    const gate = new Gate();
    await mockSettings(page, { hold: gate });
    await page.goto('/settings');
    // The account data card mounts too; name the settings card explicitly.
    await expect(page.locator('[aria-busy="true"][aria-label="Loading settings"]')).toBeVisible();
    gate.release();
  });

  test('empty: no configured quota limit is an honest empty card', async ({ page }) => {
    await mockSettings(page, { settings: settings({ quotas: {} }) });
    await page.goto('/settings');
    await expect(page.getByText('No quota limits configured')).toBeVisible();
  });

  test('partial: runtime facts and the configured limits both render', async ({ page }) => {
    await mockSettings(page);
    await page.goto('/settings');
    await expect(page.getByText('Runtime', { exact: true })).toBeVisible();
    await expect(page.getByText('Quota limits', { exact: true })).toBeVisible();
    await expect(page.getByText('100 calls')).toBeVisible();
  });

  test('stale: a window that ended is shown with its dates, not hidden', async ({ page }) => {
    await mockSettings(page, {
      settings: settings({
        quotaWindow: {
          startedAt: '2026-10-01T00:00:00.000Z',
          resetsAt: '2026-10-31T00:00:00.000Z',
        },
      }),
    });
    await page.goto('/settings');
    await expect(page.getByText('Quota window')).toBeVisible();
  });

  test('error: a failed settings read shows the message and a retry', async ({ page }) => {
    await mockSettings(page, { failure: { status: 500, message: 'Settings store unreadable' } });
    await page.goto('/settings');
    await expect(
      page.getByRole('alert').filter({ hasText: 'Could not load control data' }),
    ).toContainText('Settings store unreadable');
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
  });

  test('disabled: an absent Credential store is reported as missing', async ({ page }) => {
    await mockSettings(page, {
      settings: settings({
        credentials: { path: 'Credential store', present: false, accounts: [], fields: [] },
      }),
    });
    await page.goto('/settings');
    await expect(page.getByText(/missing/)).toBeVisible();
  });
});
