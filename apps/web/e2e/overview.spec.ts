import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { empty, many, mixed, single, type OverviewFixture } from './overview.fixtures';

/**
 * The proxy status fetch sends the session cookie, so a browser accepts its
 * response only with a concrete origin and credentials allowed - never a
 * wildcard.
 */
const cors = (request: import('@playwright/test').Request) => ({
  'access-control-allow-origin': request.headers()['origin'] ?? '*',
  'access-control-allow-credentials': 'true',
});
const SHOTS = path.resolve(process.cwd(), '../../.scratch/qa/2026-12-15');

/**
 * The dashboard's API origin comes from NEXT_PUBLIC_CONTROL_API_URL at dev
 * start, so match by path. A document request or an RSC navigation payload
 * must reach Next, not the mock.
 */
function isApiRequest(request: import('@playwright/test').Request, pathname: string) {
  const url = new URL(request.url());
  return (
    url.pathname.endsWith(pathname) &&
    !url.searchParams.has('_rsc') &&
    request.resourceType() !== 'document'
  );
}

const json = (route: import('@playwright/test').Route, body: unknown) =>
  route.fulfill({ json: body, headers: cors(route.request()) });

const failure = (route: import('@playwright/test').Route, message: string) =>
  route.fulfill({
    status: 500,
    contentType: 'application/json',
    headers: cors(route.request()),
    body: JSON.stringify({ message }),
  });

async function mock(page: Page, fixture: OverviewFixture, options: { fail?: boolean } = {}) {
  const fail = options.fail ?? false;
  await page.route('**/providers*', (route) =>
    isApiRequest(route.request(), '/providers')
      ? fail
        ? failure(route, 'Control state is temporarily unavailable')
        : json(route, fixture.providers)
      : route.continue(),
  );
  await page.route('**/quotas*', (route) =>
    isApiRequest(route.request(), '/quotas') ? json(route, fixture.quotas) : route.continue(),
  );
  await page.route('**/decisions*', (route) =>
    isApiRequest(route.request(), '/decisions') ? json(route, fixture.decisions) : route.continue(),
  );
  await page.route('**/pin', (route) =>
    isApiRequest(route.request(), '/pin') ? json(route, fixture.pin) : route.continue(),
  );
  await page.route('**/routing-readiness', (route) =>
    isApiRequest(route.request(), '/routing-readiness')
      ? json(route, fixture.readiness)
      : route.continue(),
  );
  await page.route('**/proxy/status', (route) =>
    isApiRequest(route.request(), '/proxy/status')
      ? fixture.proxy
        ? json(route, fixture.proxy)
        : route.fulfill({
            status: 503,
            contentType: 'application/json',
            headers: cors(route.request()),
            body: JSON.stringify({ message: 'The MySQL proxy is unreachable' }),
          })
      : route.continue(),
  );
}

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, name) });
}

const table = (page: Page) => page.locator('table tbody tr');

test.describe('overview', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('mixed providers: one entry per cause, errors first, filter, fold, mobile', async ({
    page,
  }) => {
    await mock(page, mixed());
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();

    const strip = page.getByRole('region', { name: 'System status' });
    await expect(strip).toContainText('3/4');
    await expect(strip).toContainText('1/3');
    await expect(strip).toContainText('0%');
    await expect(strip).toContainText('Online');

    // The free-beta card now opens the Overview, so the Services table can
    // start below the fold; it must still render and scroll into view.
    // Unmeasured is its own state: not a Ready and not a Blocked pill.
    const aiRow = table(page).filter({ hasText: 'AI' }).first();
    await expect(aiRow.getByText('Unmeasured').first()).toBeVisible();
    await expect(aiRow.getByText('Blocked')).toHaveCount(0);

    await table(page).first().scrollIntoViewIfNeeded();
    await expect(table(page).first()).toBeInViewport();
    await shot(page, 'overview-after-1440.png');

    // One root cause per group: the guard, the exhausted Provider, the low quota
    // and the unknown measurement. The unconfigured Provider is not an error.
    await expect(page.getByText('Allowance guard', { exact: true })).toHaveCount(1);
    await expect(page.getByText(/Cloudflare · Allowance exhausted/)).toHaveCount(1);
    await expect(page.getByText(/Cloudflare · Low allowance/)).toHaveCount(1);
    await expect(page.getByText(/Context7 · Allowance unknown/)).toHaveCount(1);
    await expect(page.getByText(/Missing credentials/)).toHaveCount(0);

    // Expanding a group shows its operations inline.
    const group = page.getByRole('button', { name: /Cloudflare · Allowance exhausted/ });
    await expect(group).toHaveAttribute('aria-expanded', 'false');
    await group.click();
    await expect(group).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByText('Database · act', { exact: true })).toBeVisible();

    // Errors first, then the filter.
    await expect(table(page)).toHaveCount(4);
    await expect(table(page).first()).toContainText('Database');
    await page.getByRole('checkbox', { name: 'Only errors' }).check();
    await expect(table(page)).toHaveCount(2);
    await page.getByRole('checkbox', { name: 'Only errors' }).uncheck();

    // Mobile: the table is replaced by cards, not a squeezed table.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('table')).toBeHidden();
    await expect(page.getByRole('list', { name: 'Services' })).toBeVisible();
    await shot(page, 'overview-after-mobile.png');
  });

  test('dark mode and keyboard expansion', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await mock(page, mixed());
    await page.goto('/');
    await expect(page.locator('html')).toHaveClass(/dark/);

    const group = page.getByRole('button', { name: /Allowance guard/ });
    await group.focus();
    await page.keyboard.press('Enter');
    await expect(group).toHaveAttribute('aria-expanded', 'true');

    await shot(page, 'overview-after-dark.png');
  });

  test('nothing configured: one setup action instead of errors', async ({ page }) => {
    await mock(page, empty());
    await page.goto('/');

    await expect(page.getByRole('heading', { name: 'Connect your first provider' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Choose a provider' })).toHaveAttribute(
      'href',
      '/connections/providers',
    );
    await expect(page.getByText('Needs attention', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Services', exact: true })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'System status' })).toContainText('0/2');

    await shot(page, 'overview-after-empty.png');
  });

  test('one provider: no +N and no errors from the unconfigured ones', async ({ page }) => {
    await mock(page, single());
    await page.goto('/');

    const strip = page.getByRole('region', { name: 'System status' });
    await expect(strip).toContainText('1/4');
    await expect(strip).toContainText('0%');
    await expect(table(page).getByText(/^\+\d+$/)).toHaveCount(0);
    await expect(page.getByText(/Missing credentials/)).toHaveCount(0);
    await expect(page.getByText(/Allowance unknown/)).toHaveCount(0);

    await shot(page, 'overview-after-single.png');
  });

  test('many providers with the proxy offline: +N cap and one proxy entry', async ({ page }) => {
    await mock(page, { ...many(), proxy: null });
    await page.goto('/');

    await expect(page.getByText('MySQL proxy unreachable', { exact: true })).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'System status' }).getByText('Offline').first(),
    ).toBeVisible();

    // Six database Providers: five stacked logos plus a +1 frame.
    const database = table(page).filter({ hasText: 'Database' }).first();
    const storage = table(page).filter({ hasText: 'Storage' }).first();
    const providers = database.getByRole('list', { name: /^Providers:/ });
    const storageProviders = storage.getByRole('list', { name: /^Providers:/ });
    await expect(providers.getByRole('img')).toHaveCount(5);
    await expect(database.getByText('+1', { exact: true })).toBeVisible();

    await shot(page, 'overview-after-provider-stack.png');

    // A muted Provider fades only its logo: the item itself stays opaque, so
    // the logo below never shows through, and the +N frame paints on top.
    // The beta card pushed the table down, so scroll it into the viewport
    // before elementFromPoint can see it.
    await database.scrollIntoViewIfNeeded();
    const opacities = await providers.getByRole('img').evaluateAll((items) =>
      items.map((item) => ({
        item: getComputedStyle(item).opacity,
        logo: getComputedStyle(item.firstElementChild!).opacity,
      })),
    );
    expect(opacities.every((entry) => entry.item === '1')).toBe(true);
    expect(opacities.some((entry) => entry.logo === '0.4')).toBe(true);
    expect(
      await database.getByText('+1', { exact: true }).evaluate((item) => {
        const box = item.getBoundingClientRect();
        const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return top === item || item.contains(top);
      }),
    ).toBe(true);

    // The stack overlaps by about 40% of a 24px logo.
    const [first, second] = await providers
      .getByRole('img')
      .evaluateAll((items) =>
        items.slice(0, 2).map((item) => item.getBoundingClientRect().toJSON()),
      );
    expect(second!.x - first!.x).toBeLessThan(first!.width * 0.7);

    // Only the hovered row spreads: no reflow of the shared table columns, and
    // the other rows keep their overlap.
    const headroomBefore = await table(page).first().locator('td').nth(3).boundingBox();
    const storageMarginBefore = await storageProviders
      .getByRole('img')
      .nth(1)
      .evaluate((item) => getComputedStyle(item).marginLeft);
    await providers.hover();
    await expect(providers.getByRole('img')).toHaveCount(6);
    await expect(database.getByText('+1', { exact: true })).toBeHidden();
    const headroomAfter = await table(page).first().locator('td').nth(3).boundingBox();
    expect(headroomAfter!.x).toBe(headroomBefore!.x);
    expect(
      await storageProviders
        .getByRole('img')
        .nth(1)
        .evaluate((item) => getComputedStyle(item).marginLeft),
    ).toBe(storageMarginBefore);
    // Wait out the margin transition, then measure: no overlap left.
    await expect
      .poll(async () => {
        const [a, b] = await providers
          .getByRole('img')
          .evaluateAll((items) =>
            items.slice(0, 2).map((item) => item.getBoundingClientRect().toJSON()),
          );
        return b!.x - a!.x - (a!.width - 1);
      })
      .toBeGreaterThanOrEqual(0);

    await shot(page, 'overview-after-many-proxy-offline.png');
  });

  test('a failed refresh keeps the old data and says it is stale', async ({ page }) => {
    let fail = false;
    await mock(page, mixed());
    await page.route('**/providers*', (route) =>
      isApiRequest(route.request(), '/providers') && fail
        ? failure(route, 'Control state is temporarily unavailable')
        : route.fallback(),
    );
    await page.goto('/');
    await expect(page.getByRole('region', { name: 'System status' })).toContainText('3/4');

    fail = true;
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(page.getByText('Stale data')).toBeVisible();
    await expect(page.getByText(/refresh failed/)).toBeVisible();
    // The data is still there, not blanked out.
    await expect(page.getByRole('region', { name: 'System status' })).toContainText('3/4');

    await shot(page, 'overview-after-stale.png');
  });

  test('an API error on first load shows the message and a working retry', async ({ page }) => {
    let fail = true;
    await mock(page, mixed());
    await page.route('**/providers*', (route) =>
      isApiRequest(route.request(), '/providers') && fail
        ? failure(route, 'Control state is temporarily unavailable')
        : route.fallback(),
    );
    await page.goto('/');

    const alert = page.getByRole('alert').filter({ hasText: 'Could not load providers' });
    await expect(alert).toContainText('Control state is temporarily unavailable');
    await expect(
      page.getByRole('region', { name: 'System status' }).getByText('Unavailable').first(),
    ).toBeVisible();

    fail = false;
    await alert.getByRole('button', { name: 'Retry' }).click();
    await expect(table(page)).toHaveCount(4);
  });
});
