import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { surfaces } from './analytics.fixtures';
import { fullReport, manyProvidersReport, noDataReport, partialReport } from './analytics.reports';

const CORS = { 'access-control-allow-origin': '*' };

/**
 * The dashboard's API origin comes from NEXT_PUBLIC_CONTROL_API_URL at dev
 * start, so match by path. A document request or an RSC navigation payload for
 * the /analytics page itself must reach Next, not the mock.
 */
function isApiRequest(request: import('@playwright/test').Request, pathname: string) {
  const url = new URL(request.url());
  return (
    url.pathname.endsWith(pathname) &&
    !url.searchParams.has('_rsc') &&
    request.resourceType() !== 'document'
  );
}
const SHOTS = path.resolve(process.cwd(), '../../.scratch/qa/2026-12-15');

async function mock(page: Page, report: unknown, failure?: { status: number; message: string }) {
  await page.route('**/adapter-surfaces*', (route) =>
    isApiRequest(route.request(), '/adapter-surfaces')
      ? route.fulfill({ json: surfaces, headers: CORS })
      : route.continue(),
  );
  await page.route('**/analytics*', (route) => {
    if (!isApiRequest(route.request(), '/analytics')) return route.continue();
    return failure
      ? route.fulfill({
          status: failure.status,
          contentType: 'application/json',
          headers: CORS,
          body: JSON.stringify({ message: failure.message }),
        })
      : route.fulfill({ json: report, headers: CORS });
  });
}

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, name) });
}

test.describe('analytics', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('no observations: toolbar, summary, reason block and at least five rows', async ({
    page,
  }) => {
    await mock(page, noDataReport());
    await page.goto('/analytics/history');
    await expect(page.getByRole('region', { name: 'Analytics filters' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Scope summary' })).toContainText('Measured 0/6');
    await expect(page.getByRole('region', { name: 'Quota headroom over time' })).toContainText(
      'Collector not run',
    );
    const rows = page.locator('tbody tr');
    expect(await rows.count()).toBeGreaterThanOrEqual(5);
    const visibleRows = await rows.evaluateAll(
      (items) =>
        items.filter((row) => {
          const box = row.getBoundingClientRect();
          return box.top >= 0 && box.bottom <= window.innerHeight;
        }).length,
    );
    expect(visibleRows).toBeGreaterThanOrEqual(5);
    await shot(page, 'analytics-no-data.png');
  });

  test('partial data: measured scopes chart, unmeasured scopes keep a reason', async ({ page }) => {
    await mock(page, partialReport());
    await page.goto('/analytics/history');
    await expect(page.getByRole('region', { name: 'Scope summary' })).toContainText('Measured 4/8');
    await expect(page.locator('.recharts-responsive-container')).toBeVisible();
    await expect(page.getByText('Allowance unknown').first()).toBeVisible();
    await expect(page.getByText('No data in range').first()).toBeVisible();
    await shot(page, 'analytics-partial.png');
  });

  test('full data: every status is counted and grouped by service', async ({ page }) => {
    await mock(page, fullReport());
    await page.goto('/analytics/history');
    const summary = page.getByRole('region', { name: 'Scope summary' });
    await expect(summary).toContainText(/Ready\s*7/);
    await expect(summary).toContainText(/Blocked\s*1/);
    await expect(page.getByRole('heading', { level: 3, name: 'AI' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 3, name: 'Notifications' })).toBeVisible();
    await shot(page, 'analytics-full.png');
  });

  test('a group header collapses and expands its rows', async ({ page }) => {
    await mock(page, fullReport());
    await page.goto('/analytics/history');
    const rows = page.locator('tbody tr:visible');
    await expect(page.getByRole('heading', { level: 3, name: 'AI' })).toBeVisible();
    const expandedRows = await rows.count();
    await expect(page.getByRole('button', { name: 'Collapse AI' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await page.getByRole('button', { name: 'Collapse AI' }).click();
    await expect(page.getByRole('button', { name: 'Expand AI' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await expect(rows).toHaveCount(expandedRows - 2);
    await page.getByRole('button', { name: 'Expand AI' }).click();
    await expect(rows).toHaveCount(expandedRows);
  });

  test('group by provider: one header per provider with status counts', async ({ page }) => {
    await mock(page, manyProvidersReport());
    await page.goto('/analytics/history?group=provider');
    await expect(page.getByRole('heading', { level: 3, name: 'Cloudflare' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 3, name: 'Oracle Cloud' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 3, name: 'Resend' })).toBeVisible();
    await shot(page, 'analytics-grouped-provider.png');
  });

  test('an API failure shows the message and a retry', async ({ page }) => {
    await mock(page, null, { status: 500, message: 'Control state is temporarily unavailable' });
    await page.goto('/analytics/history');
    await expect(
      page.getByRole('alert').filter({ hasText: 'Could not load control data' }),
    ).toContainText('Control state is temporarily unavailable');
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
    await shot(page, 'analytics-error.png');
  });

  test('an outdated API payload fails clearly instead of crashing', async ({ page }) => {
    await page.route('**/adapter-surfaces*', (route) =>
      isApiRequest(route.request(), '/adapter-surfaces')
        ? route.fulfill({ json: surfaces, headers: CORS })
        : route.continue(),
    );
    await page.route('**/analytics*', (route) => {
      if (!isApiRequest(route.request(), '/analytics')) return route.continue();
      return route.fulfill({
        json: {
          from: '2026-12-08T09:00:00.000Z',
          to: '2026-12-15T09:00:00.000Z',
          series: [],
        },
        headers: CORS,
      });
    });
    await page.goto('/analytics/history');
    await expect(
      page.getByRole('alert').filter({ hasText: 'Could not load control data' }),
    ).toContainText('outdated analytics response');
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
  });

  test('filters and sort survive a reload through the URL', async ({ page }) => {
    await mock(page, partialReport());
    await page.goto('/analytics/history?capability=search&range=24h');
    await expect(page.getByRole('button', { name: '24h' })).toHaveAttribute('aria-pressed', 'true');
    await page.reload();
    await expect(page.getByRole('button', { name: '24h' })).toHaveAttribute('aria-pressed', 'true');

    // A click before hydration has no handler; retry until the URL changes.
    await expect(async () => {
      await page.getByRole('button', { name: '30d' }).click();
      expect(page.url()).toContain('range=30d');
    }).toPass();
    await page.reload();
    await expect(page.getByRole('button', { name: '30d' })).toHaveAttribute('aria-pressed', 'true');

    await page.getByRole('button', { name: 'Headroom' }).click();
    await expect(page).toHaveURL(/sort=headroom/);
    await expect(page).toHaveURL(/dir=asc/);
    await page.reload();
    await expect(page.getByRole('columnheader', { name: 'Headroom' })).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
  });

  test('the layout stays inside the viewport at every breakpoint', async ({ page }) => {
    await mock(page, partialReport());
    for (const width of [390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/analytics/history');
      await expect(page.getByRole('region', { name: 'Analytics filters' })).toBeVisible();
      await expect(page.getByRole('region', { name: 'Scope summary' })).toBeVisible();
      await expect(page.getByText('Scope coverage')).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(0);
    }
  });

  test.describe('mobile', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('each row becomes a card without horizontal scrolling', async ({ page }) => {
      await mock(page, partialReport());
      await page.goto('/analytics/history');
      await expect(page.locator('table')).toBeHidden();
      await expect(page.locator('article')).toHaveCount(8);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
      await shot(page, 'analytics-mobile.png');
    });
  });
});
