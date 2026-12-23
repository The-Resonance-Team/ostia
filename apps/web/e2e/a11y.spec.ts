import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Request } from '@playwright/test';
import { surfaces } from './analytics.fixtures';
import { fullReport } from './analytics.reports';
import { mixed } from './overview.fixtures';

/**
 * Accessibility gate for the dashboard's main routes in both colour schemes.
 * The API is mocked with the same fixtures the other specs use, so the pages
 * are audited with data in them, not only as empty shells. A route the mock
 * does not know answers 404, which audits that page's error state too.
 *
 * Lighthouse covers the shell once by hand; this spec keeps it from
 * regressing in CI (WCAG 2.0/2.1 A and AA rules, every impact level).
 */
const ROUTES = [
  '/',
  '/analytics',
  '/analytics/history',
  '/analytics/quotas',
  '/api-keys',
  '/api-keys/manage',
  '/api-keys/new',
  '/connections',
  '/connections/providers',
  '/connections/aws',
  '/connections/cloudflare',
  '/credentials',
  '/flows',
  '/inventory',
  '/mcp-access',
  '/providers',
  '/services',
  '/settings',
  '/settings/appearance',
  '/system',
] as const;

const API_ORIGIN = 'http://127.0.0.1:3001';

/** A document or an RSC navigation payload must reach Next, never the mock. */
function isApiRequest(request: Request) {
  const url = new URL(request.url());
  return (
    url.origin === API_ORIGIN &&
    !url.searchParams.has('_rsc') &&
    request.resourceType() !== 'document'
  );
}

async function mockApi(page: Page, options: { stall?: boolean } = {}) {
  const overview = mixed();
  const bodies: Record<string, unknown> = {
    '/providers': overview.providers,
    '/quotas': overview.quotas,
    '/decisions': overview.decisions,
    '/pin': overview.pin,
    '/routing-readiness': overview.readiness,
    '/adapter-surfaces': surfaces,
    '/analytics': fullReport(),
  };
  if (overview.proxy) bodies['/proxy/status'] = overview.proxy;

  await page.route(API_ORIGIN + '/**', (route) => {
    const request = route.request();
    if (!isApiRequest(request)) return route.continue();
    // A request that never answers keeps the page in its loading state.
    if (options.stall) return new Promise<void>(() => {});
    const headers = {
      'access-control-allow-origin': request.headers()['origin'] ?? '*',
      'access-control-allow-credentials': 'true',
    };
    const body = bodies[new URL(request.url()).pathname];
    return body === undefined
      ? route.fulfill({
          status: 404,
          contentType: 'application/json',
          headers,
          body: JSON.stringify({ message: 'not mocked' }),
        })
      : route.fulfill({ json: body, headers });
  });
}

async function expectNoViolations(page: Page, path: string, options: { stall?: boolean } = {}) {
  await mockApi(page, options);
  await page.goto(path);
  // `next dev` compiles a route on its first request, so allow for that.
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 });
  // A colour transition still running when axe measures yields a blend of the
  // two schemes, not a real contrast failure.
  await page.addStyleTag({
    content: '*,*::before,*::after{transition:none!important;animation:none!important}',
  });

  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    // The Next.js dev overlay is not part of the product.
    .exclude('nextjs-portal')
    .analyze();

  expect(
    violations.map((violation) => ({
      rule: violation.id,
      impact: violation.impact,
      nodes: violation.nodes.slice(0, 3).map((node) => ({
        target: node.target.join(' '),
        html: node.html.slice(0, 160),
        why: node.failureSummary?.split('\n').slice(0, 3).join(' '),
      })),
    })),
  ).toEqual([]);
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`a11y (${colorScheme})`, () => {
    test.use({ viewport: { width: 1440, height: 900 }, colorScheme });

    for (const path of ROUTES) {
      test(`${path} has no WCAG A/AA violations`, async ({ page }) => {
        await expectNoViolations(page, path);
      });
    }
  });
}

/**
 * The loading state is only on screen until the API answers, so a timing-based
 * run catches it by luck. Stalling every request audits it every time.
 */
test.describe('a11y (loading)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  for (const path of ROUTES) {
    test(`${path} has no WCAG A/AA violations while loading`, async ({ page }) => {
      await expectNoViolations(page, path, { stall: true });
    });
  }
});

/** The narrow layouts swap tables for cards, which the wide pass never renders. */
test.describe('a11y (phone)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  for (const path of ['/', '/analytics', '/analytics/quotas', '/services', '/providers']) {
    test(`${path} has no WCAG A/AA violations`, async ({ page }) => {
      await expectNoViolations(page, path);
    });
  }
});
