import { json } from '../fake-server';

/** Per-account mutable state of the fake, mirroring the real API's resources. */
type AccountState = {
  d1: Map<string, string>;
  kv: Map<string, string>;
  r2: Set<string>;
  queues: Map<string, string>;
};

/**
 * A stateful stand-in for the Cloudflare `client/v4` endpoints the adapters
 * call. It token-checks like the real API (401 on a bad token), scopes every
 * resource by account id, and answers the same envelopes.
 */
export function fakeCloudflare() {
  const tokens: Record<string, string> = {
    'token-default': 'acc-default',
    'token-work': 'acc-work',
  };
  const accounts = new Map<string, AccountState>();
  const state = (id: string): AccountState => {
    let entry = accounts.get(id);
    if (!entry) {
      entry = { d1: new Map(), kv: new Map(), r2: new Set(), queues: new Map() };
      accounts.set(id, entry);
    }
    return entry;
  };

  const unauthorized = () =>
    json({ success: false, errors: [{ code: 10000, message: 'Authentication error' }] }, 401);
  const unsupported = (method: string, path: string) =>
    json({ success: false, errors: [{ message: `unsupported ${method} ${path}` }] }, 404);
  const page = (items: unknown[]) => ({
    success: true,
    result: items,
    result_info: {
      page: 1,
      per_page: 100,
      count: items.length,
      total_count: items.length,
      total_pages: 1,
    },
  });

  return async (request: Request, url: URL): Promise<Response> => {
    const token = (request.headers.get('authorization') ?? '').replace(/^Bearer /u, '');
    const accountId = tokens[token];
    if (!accountId) return unauthorized();

    const path = url.pathname.replace(/^\/client\/v4/u, '');
    const match = path.match(
      /^\/accounts\/([^/]+)\/(d1\/database|storage\/kv\/namespaces|r2\/buckets|queues)(?:\/([^/]+))?$/u,
    );
    if (!match) return unsupported(request.method, path);
    const [, inAccount, service, id] = match;
    if (inAccount !== accountId)
      return json({ success: false, errors: [{ message: 'no such account' }] }, 403);
    const s = state(accountId);

    if (service === 'd1/database') {
      if (request.method === 'GET' && !id) {
        return json(page([...s.d1].map(([uuid, name]) => ({ uuid, name }))));
      }
      if (request.method === 'POST' && !id) {
        const body = (await request.json()) as { name: string };
        const uuid = crypto.randomUUID();
        s.d1.set(uuid, body.name);
        return json({ success: true, result: { uuid, name: body.name } });
      }
      if (request.method === 'DELETE' && id) {
        s.d1.delete(id);
        return json({ success: true, result: null });
      }
    }

    if (service === 'storage/kv/namespaces') {
      if (request.method === 'GET' && !id) {
        return json(page([...s.kv].map(([namespaceId, title]) => ({ id: namespaceId, title }))));
      }
      if (request.method === 'POST' && !id) {
        const body = (await request.json()) as { title: string };
        const namespaceId = crypto.randomUUID().replace(/-/gu, '').slice(0, 32);
        s.kv.set(namespaceId, body.title);
        return json({ success: true, result: { id: namespaceId, title: body.title } });
      }
      if (request.method === 'DELETE' && id) {
        s.kv.delete(id);
        return json({ success: true, result: null });
      }
    }

    if (service === 'r2/buckets') {
      if (request.method === 'GET' && !id) {
        return json({ success: true, result: { buckets: [...s.r2].map((name) => ({ name })) } });
      }
      if (request.method === 'POST' && !id) {
        const body = (await request.json()) as { name: string };
        s.r2.add(body.name);
        return json({ success: true, result: { name: body.name } });
      }
      if (request.method === 'DELETE' && id) {
        s.r2.delete(id);
        return json({ success: true, result: null });
      }
    }

    if (service === 'queues') {
      if (request.method === 'GET' && !id) {
        return json(
          page(
            [...s.queues].map(([queueId, queueName]) => ({
              queue_id: queueId,
              queue_name: queueName,
            })),
          ),
        );
      }
      if (request.method === 'POST' && !id) {
        const body = (await request.json()) as { queue_name: string };
        const queueId = crypto.randomUUID();
        s.queues.set(queueId, body.queue_name);
        return json({ success: true, result: { queue_id: queueId, queue_name: body.queue_name } });
      }
      if (request.method === 'DELETE' && id) {
        s.queues.delete(id);
        return json({ success: true, result: null });
      }
    }

    return unsupported(request.method, path);
  };
}
