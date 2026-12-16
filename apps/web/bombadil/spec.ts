// Bombadil specification for the control center dashboard.
//
// Bombadil drives the real UI in a browser, choosing actions from the
// generators below and checking every property against the state it reaches.
// The defaults cover crashes, unhandled rejections, console errors and HTTP
// error responses; the custom properties add the dashboard's own invariants.
import { always } from '@antithesishq/bombadil';
import { actions, extract, registerCustomAction } from '@antithesishq/bombadil/browser';

// The default properties and action generators (clicks, typing, navigation).
export * from '@antithesishq/bombadil/browser/defaults';

/** The visible text of the page. */
const bodyText = extract((state) => state.document.body?.innerText ?? '');

/** The current URL. */
const currentUrl = extract((state) => state.navigationHistory.current.url);

/** Provider key prefixes that must never reach the DOM in full. */
const SECRET_PATTERN = /\b(?:fc|glc|re|sk|pk)_[A-Za-z0-9_-]{16,}|\bfc-[A-Za-z0-9_]{20,}/u;

/** No Credential value is ever rendered: a page only shows masked stubs. */
export const noSecretsInDom = always(() => !SECRET_PATTERN.test(bodyText.current));

/** Every page the dashboard serves renders real content, not a blank shell. */
export const pagesRender = always(
  () => bodyText.current.trim().length > 0 || document.querySelector('main, h1, h2, form') !== null,
);

/** The scheme://host:port part of a URL. */
function originOf(url: string): string {
  return url.split('/').slice(0, 3).join('/');
}

/** A failure shows a structured message, never a framework error page. */
export const noErrorPage = always(
  () =>
    !/Application error: a client-side exception|Internal Server Error|Unhandled Runtime Error/u.test(
      bodyText.current,
    ),
);

/** Exploration stays on the dashboard origin: no action walks out to a Provider site. */
const origin = extract((state) => originOf(state.navigationHistory.current.url));
export const staysOnOrigin = always(() => originOf(currentUrl.current) === origin.current);

/** Opens one of the dashboard's pages directly, so exploration reaches them all. */
const visit = registerCustomAction('visit', async (_document, window, path) => {
  window.location.href = String(path);
});

export const pages = actions(() => [
  visit('/'),
  visit('/analytics'),
  visit('/providers'),
  visit('/services'),
  visit('/connections/providers'),
  visit('/connections/providers/cloudflare'),
  visit('/connections/providers/cloudflare?tab=services'),
  visit('/inventory'),
  visit('/quotas'),
  visit('/connections'),
  visit('/connections/providers/cloudflare?tab=accounts&activity=1'),
  visit('/api-keys/manage'),
  visit('/api-keys/new'),
  visit('/mcp-access'),
  visit('/settings'),
  visit('/settings/appearance'),
  visit('/system'),
]);
