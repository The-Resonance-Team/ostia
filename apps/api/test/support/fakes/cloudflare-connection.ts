import { json } from '../fake-server';

/** What the fake Cloudflare API should do for the next request. */
export type CloudflareFixtureScenario =
  'success' | 'unauthorized' | 'forbidden' | 'rate-limit' | 'timeout' | 'malformed';

/** One token the fake accepts, with the accounts and permissions it grants. */
export type CloudflareFixtureToken = {
  readonly value: string;
  readonly id: string;
  readonly accounts: readonly string[];
  readonly permissions?: Readonly<Record<string, number>>;
};

export type CloudflareFixtureOptions = {
  /** Read per request, so a test can flip the upstream between calls. */
  scenario?: CloudflareFixtureScenario;
  accounts?: readonly { id: string; name: string }[];
  tokens?: readonly CloudflareFixtureToken[];
  /** How long the timeout scenario holds the request. */
  delayMs?: number;
  pageSize?: number;
};

export const FIXTURE_ACCOUNT_A = 'a'.repeat(32);
export const FIXTURE_ACCOUNT_B = 'b'.repeat(32);
export const FIXTURE_TOKEN_1 = 'fixture-primary-token';
export const FIXTURE_TOKEN_2 = 'fixture-secondary-token';
export const FIXTURE_TOKEN_ID_1 = 'f'.repeat(32);
export const FIXTURE_TOKEN_ID_2 = 'e'.repeat(32);

const DEFAULT_ACCOUNTS = [
  { id: FIXTURE_ACCOUNT_A, name: 'Primary Cloud' },
  { id: FIXTURE_ACCOUNT_B, name: 'Shared Cloud' },
];

const DEFAULT_TOKENS: readonly CloudflareFixtureToken[] = [
  {
    value: FIXTURE_TOKEN_1,
    id: FIXTURE_TOKEN_ID_1,
    accounts: [FIXTURE_ACCOUNT_A, FIXTURE_ACCOUNT_B],
    permissions: { [FIXTURE_ACCOUNT_A]: 4, [FIXTURE_ACCOUNT_B]: 2 },
  },
  {
    value: FIXTURE_TOKEN_2,
    id: FIXTURE_TOKEN_ID_2,
    accounts: [FIXTURE_ACCOUNT_A],
    permissions: { [FIXTURE_ACCOUNT_A]: 2 },
  },
];

const error = (status: number, message: string) =>
  json({ success: false, errors: [{ code: status * 100, message }] }, status);

/**
 * Replay the Cloudflare `client/v4` endpoints the connection layer calls:
 * account discovery (paginated), token verification and policies, and the
 * service read endpoints. Every scenario is selected per request through
 * `options.scenario`, so a test can turn a working token into a revoked one.
 */
export function cloudflareConnectionFixture(
  options: CloudflareFixtureOptions = {},
): (request: Request, url: URL) => Response | Promise<Response> {
  const accounts = options.accounts ?? DEFAULT_ACCOUNTS;
  const tokens = options.tokens ?? DEFAULT_TOKENS;
  const pageSize = options.pageSize ?? 2;
  const delayMs = options.delayMs ?? 250;

  return async (request, url) => {
    switch (options.scenario ?? 'success') {
      case 'unauthorized':
        return error(401, 'Authentication error');
      case 'forbidden':
        return error(403, 'Unauthorized to access requested resource');
      case 'rate-limit':
        return error(429, 'Rate limited');
      case 'timeout':
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        break;
      case 'malformed':
        return new Response('this is not json', {
          status: 200,
          headers: { 'content-type': 'text/plain' },
        });
      case 'success':
        break;
    }

    const value = (request.headers.get('authorization') ?? '').replace(/^Bearer /u, '');
    const token = tokens.find((entry) => entry.value === value);
    if (!token) return error(401, 'Authentication error');
    const visible = accounts.filter(({ id }) => token.accounts.includes(id));
    const path = url.pathname.replace(/^\/client\/v4/u, '');

    if (path === '/accounts' && request.method === 'GET') {
      const page = Number(url.searchParams.get('page') ?? '1');
      const perPage = Math.min(Number(url.searchParams.get('per_page') ?? pageSize), pageSize);
      const slice = visible.slice((page - 1) * perPage, page * perPage);
      return json({
        success: true,
        result: slice,
        result_info: {
          page,
          per_page: perPage,
          count: slice.length,
          total_count: visible.length,
          total_pages: Math.max(1, Math.ceil(visible.length / perPage)),
        },
      });
    }

    if (path === '/user/tokens/verify' && request.method === 'GET') {
      return json({ success: true, result: { id: token.id, status: 'active' } });
    }

    const policy = path.match(/^\/user\/tokens\/([^/]+)$/u);
    if (policy && request.method === 'GET') {
      if (policy[1] !== token.id) return error(404, 'Token not found');
      return json({
        success: true,
        result: {
          id: token.id,
          policies: visible
            .filter(({ id }) => (token.permissions?.[id] ?? 0) > 0)
            .map(({ id }) => ({
              effect: 'allow',
              resources: { [`com.cloudflare.api.account.${id}`]: '*' },
              permission_groups: Array.from(
                { length: token.permissions?.[id] ?? 0 },
                (_, index) => ({ id: `group-${id}-${index}` }),
              ),
            })),
        },
      });
    }

    if (path === '/zones' && request.method === 'GET') {
      const accountId = url.searchParams.get('account.id');
      return accountId !== null && token.accounts.includes(accountId)
        ? json({ success: true, result: [] })
        : error(403, 'Unauthorized to access requested resource');
    }

    const service = path.match(/^\/accounts\/([^/]+)\//u);
    if (service && request.method === 'GET') {
      if (!token.accounts.includes(service[1]!))
        return error(403, 'Unauthorized to access requested resource');
      return json({ success: true, result: [] });
    }

    return error(404, `unsupported ${request.method} ${path}`);
  };
}
