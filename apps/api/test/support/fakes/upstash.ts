import { json } from '../fake-server';

/** One Upstash account: its Developer API identity and its resources. */
type AccountState = {
  email: string;
  /** The API key doubles as the Redis REST token (Bearer) on the data plane. */
  apiKey: string;
  redis: { database_id: string; database_name: string }[];
  qstash: { id: string; customer_id?: string }[];
  /** The account's Redis keys → values, shared by every database host. */
  data: Map<string, string>;
};

/**
 * A stateful stand-in for the Upstash endpoints the adapters call:
 *
 * - `GET /v2/redis/databases` and `GET /v2/qstash/users` - the Developer API,
 *   with HTTP Basic auth (email:API key);
 * - `/{set,get,del}/{key}` - the Redis REST data plane, with
 *   `Authorization: Bearer <API key>`; `set` reads the raw POST body.
 *
 * A Basic identity or a Bearer token that matches no account is a 401, like
 * the real API. Each account has its own databases, QStash users and keys.
 */
export function fakeUpstash() {
  const accounts = new Map<string, AccountState>([
    [
      'default',
      {
        email: 'dev@example.com',
        apiKey: 'key-default',
        redis: [
          { database_id: '96ad0856-03b1-4ee7-9666-e81abd0349e1', database_name: 'sessions' },
          { database_id: 'a7be1967-14c2-4ff8-a777-f92bce1450f2', database_name: 'rate-limits' },
        ],
        qstash: [{ id: '99a4c327-31f0-490f-a594-043ade84085a', customer_id: 'dev@example.com' }],
        data: new Map(),
      },
    ],
    [
      'work',
      {
        email: 'ops@example.com',
        apiKey: 'key-work',
        redis: [
          { database_id: 'b1c2d3e4-1111-4222-8333-9444a555b666', database_name: 'jobs-cache' },
        ],
        qstash: [{ id: 'aa11bb22-3333-4444-8555-666677778888' }],
        data: new Map(),
      },
    ],
  ]);

  const byIdentity = (email: string, apiKey: string) =>
    [...accounts.values()].find((account) => account.email === email && account.apiKey === apiKey);
  const byToken = (token: string) =>
    [...accounts.values()].find((account) => account.apiKey === token);

  const unauthorized = () => json({ error: 'Invalid credentials' }, 401);

  return async (request: Request, url: URL): Promise<Response> => {
    const authorization = request.headers.get('authorization') ?? '';

    if (authorization.startsWith('Basic ')) {
      const [email, apiKey] = Buffer.from(authorization.slice('Basic '.length), 'base64')
        .toString()
        .split(':');
      const account = byIdentity(email, apiKey);
      if (!account) return unauthorized();
      if (request.method === 'GET' && url.pathname === '/v2/redis/databases') {
        return json(account.redis);
      }
      if (request.method === 'GET' && url.pathname === '/v2/qstash/users') {
        return json(account.qstash);
      }
      return json({ error: `unsupported ${request.method} ${url.pathname}` }, 404);
    }

    if (authorization.startsWith('Bearer ')) {
      const account = byToken(authorization.slice('Bearer '.length));
      if (!account) return json({ error: 'WRONGPASS invalid password' }, 401);
      const match = url.pathname.match(/^\/(set|get|del)\/(.+)$/u);
      if (!match) return json({ error: `unsupported ${request.method} ${url.pathname}` }, 404);
      const [, command, encodedKey] = match;
      const key = decodeURIComponent(encodedKey);
      if (command === 'set') {
        account.data.set(key, await request.text());
        return json({ result: 'OK' });
      }
      if (command === 'get') {
        return json({ result: account.data.get(key) ?? null });
      }
      const deleted = account.data.delete(key);
      return json({ result: deleted ? 1 : 0 });
    }

    return unauthorized();
  };
}
