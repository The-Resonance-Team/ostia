import { expect, test, type BrowserContext, type Page, type Response } from '@playwright/test';

/**
 * Browser-level proof of the Wave 2 gate: two users sign in through the apex
 * and land on their own subdomains, each keeping a host-only session cookie.
 *
 * Hosts are mapped to loopback by `--host-resolver-rules` in
 * playwright.config.ts, and the fixture API (apps/api/test/playwright) onboards
 * Alice and Bob into alice.ostia.test and bob.ostia.test.
 */
const APEX = 'ostia.test';
const ALICE = 'alice.ostia.test';
const BOB = 'bob.ostia.test';
const API_PORT = 3001;
const WEB_PORT = 3100;

const api = (host: string): string => `http://${host}:${API_PORT}`;
const web = (host: string): string => `http://${host}:${WEB_PORT}`;

function signInUrl(input: { email: string; returnTo?: string }): string {
  const query = new URLSearchParams({ email: input.email });
  if (input.returnTo !== undefined) query.set('returnTo', input.returnTo);
  return `${api(APEX)}/auth/sign-in?${query.toString()}`;
}

/**
 * The handoff URL names the tenant host without a port (production is behind
 * 443). Locally the API listens on API_PORT, so a browser addresses the same
 * host there: cookies ignore the port, the Host header carries it.
 */
function onApiPort(url: URL): URL {
  const target = new URL(url.toString());
  target.port = String(API_PORT);
  return target;
}

/** The session cookie the browser would send to this host, if any. */
async function sessionCookie(context: BrowserContext, host: string): Promise<string | undefined> {
  const cookies = await context.cookies(api(host));
  return cookies.find((cookie) => cookie.name === 'ostia_session')?.value;
}

/**
 * Starts a sign-in and stops at the tenant handoff URL without consuming it,
 * so a test can replay the code on the right host and on the wrong one.
 */
async function captureHandoff(
  page: Page,
  input: { email: string; returnTo?: string },
): Promise<URL> {
  let handoff: string | undefined;
  const onResponse = (response: Response): void => {
    if (!response.url().includes('/auth/callback')) return;
    const location = response.headers()['location'];
    if (location !== undefined) handoff = location;
  };
  page.on('response', onResponse);
  // The handoff navigation is portless (production is behind 443) and fails
  // locally; the callback already answered with the URL we need.
  await page.goto(signInUrl(input)).catch(() => undefined);
  page.off('response', onResponse);
  // Let the failed navigation commit its error page, or it interrupts ours.
  await page
    .waitForURL((url) => url.protocol === 'chrome-error:', { timeout: 5_000 })
    .catch(() => undefined);
  if (handoff === undefined) throw new Error('The sign-in flow did not reach a handoff URL');
  return new URL(handoff);
}

/** Walks the whole flow and returns the tenant response for the return path. */
async function signIn(page: Page, input: { email: string; returnTo?: string }) {
  const handoff = await captureHandoff(page, input);
  return await page.goto(onApiPort(handoff).toString());
}

test.describe('login and onboarding on two subdomains', () => {
  test('both users sign in through the apex and each host keeps its own session', async ({
    page,
    context,
    browser,
  }) => {
    const alice = await signIn(page, {
      email: 'alice@example.test',
      returnTo: '/workspace/current',
    });
    expect(alice?.status()).toBe(200);
    expect(await alice?.json()).toMatchObject({
      workspace: { slug: 'alice' },
      principal: { kind: 'operator_user', role: 'owner' },
    });
    const aliceCookie = await sessionCookie(context, ALICE);
    if (aliceCookie === undefined) throw new Error('Alice has no session cookie');
    expect(await sessionCookie(context, BOB)).toBeUndefined();

    // Alice's cookie presented on Bob's host is anonymous there: the session
    // row is bound to the host as well as to the Workspace.
    const copied = await browser.newContext();
    await copied.addCookies([{ name: 'ostia_session', value: aliceCookie, url: api(BOB) }]);
    const copiedPage = await copied.newPage();
    const rejected = await copiedPage.goto(`${api(BOB)}/workspace/current`);
    expect(rejected?.status()).toBe(401);
    await copied.close();

    const bob = await signIn(page, { email: 'bob@example.test', returnTo: '/workspace/current' });
    expect(bob?.status()).toBe(200);
    expect(await bob?.json()).toMatchObject({
      workspace: { slug: 'bob' },
      principal: { kind: 'operator_user', role: 'owner' },
    });
    const bobCookie = await sessionCookie(context, BOB);
    if (bobCookie === undefined) throw new Error('Bob has no session cookie');
    expect(bobCookie).not.toBe(aliceCookie);
    // Both sessions coexist: each host still sees exactly its own cookie.
    expect(await sessionCookie(context, ALICE)).toBe(aliceCookie);
    expect(await sessionCookie(context, BOB)).toBe(bobCookie);
  });

  test('the apex handoff is single-use and bound to its host', async ({ page, context }) => {
    const first = await captureHandoff(page, { email: 'alice@example.test' });
    expect(first.hostname).toBe(ALICE);

    await page.goto(onApiPort(first).toString());
    const session = await sessionCookie(context, ALICE);
    expect(session).toBeDefined();

    const replay = await page.goto(onApiPort(first).toString());
    expect(replay?.status()).toBe(401);

    const second = await captureHandoff(page, { email: 'alice@example.test' });
    const wrongHost = onApiPort(second);
    wrongHost.hostname = BOB;
    const refused = await page.goto(wrongHost.toString());
    expect(refused?.status()).toBe(401);

    // The wrong-host attempt consumed nothing: the code still works where minted.
    await page.goto(onApiPort(second).toString());
    const exchanged = await sessionCookie(context, ALICE);
    expect(exchanged).toBeDefined();
    expect(exchanged).not.toBe(session);
  });

  test('a non-member target Workspace is refused with 403', async ({ page, context }) => {
    const response = await page.goto(
      signInUrl({ email: 'alice@example.test', returnTo: `${api(BOB)}/settings` }),
    );
    expect(response?.status()).toBe(403);
    expect(await response?.json()).toMatchObject({
      message: 'You are not a member of that Workspace',
    });
    expect(await sessionCookie(context, ALICE)).toBeUndefined();
    expect(await sessionCookie(context, BOB)).toBeUndefined();
  });

  test('the dashboard resolves the apex and both subdomains to their Workspace', async ({
    page,
  }) => {
    for (const [host, scope] of [
      [APEX, 'local'],
      [ALICE, 'alice'],
      [BOB, 'bob'],
    ] as const) {
      await page.goto(`${web(host)}/settings/appearance`);
      await expect(page.locator('[data-workspace]')).toHaveAttribute('data-workspace', scope);
    }
  });
});
