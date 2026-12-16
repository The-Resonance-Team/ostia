import { expect, mock, spyOn, test } from 'bun:test';
function MockEntrypoint() {}
mock.module('cloudflare:workers', () => ({ WorkerEntrypoint: MockEntrypoint }));
const { default: worker } = await import('../src/remote/worker');

const origin = 'https://control-mcp.test';
const redirect = 'http://127.0.0.1:49123/callback';
const resource = `${origin}/mcp`;
const verifier = 'test-pkce-verifier-must-be-at-least-43-characters';
const challenge = Buffer.from(
  await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
).toString('base64url');

const handle = async (response: Response) => {
  const page = await response.text();
  return { page, handle: /name="handle" value="([^"]+)"/u.exec(page)?.[1] ?? '' };
};

test('remote MCP authenticates with Cloudflare before accepting consent and issuing a scoped token', async () => {
  const values = new Map<string, string>();
  const env = {
    PUBLIC_URL: origin,
    CONTROL_API_URL: 'https://control-api.test',
    CONTROL_MCP_BRIDGE_TOKEN: 'bridge-only',
    VERCEL_AUTOMATION_BYPASS_SECRET: 'automation-only',
    ACCESS_CLIENT_ID: 'cloudflare-client',
    ACCESS_CLIENT_SECRET: 'cloudflare-secret',
    ACCESS_AUTHORIZATION_URL: 'https://access.test/authorize',
    ACCESS_TOKEN_URL: 'https://access.test/token',
    ACCESS_USERINFO_URL: 'https://access.test/userinfo',
    OAUTH_KV: {
      get: async (key: string, type?: string | { type?: string }) => {
        const value = values.get(key);
        if (value === undefined) return null;
        return (typeof type === 'string' ? type : type?.type) === 'json'
          ? JSON.parse(value)
          : value;
      },
      put: async (key: string, value: string) => {
        values.set(key, value);
      },
      delete: async (key: string) => {
        values.delete(key);
      },
      list: async ({ prefix }: { prefix: string }) => ({
        keys: [...values.keys()].filter((key) => key.startsWith(prefix)).map((name) => ({ name })),
        list_complete: true,
      }),
    },
  };
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(result: Promise<unknown>) {
      pending.push(result);
    },
  } as Parameters<typeof worker.fetch>[2];
  const cookies = new Map<string, string>();
  const call = async (path: string, options?: RequestInit) => {
    const headers = new Headers(options?.headers);
    if (cookies.size)
      headers.set('cookie', [...cookies].map(([key, value]) => `${key}=${value}`).join('; '));
    const response = await worker.fetch(
      new Request(new URL(path, origin).href, { ...options, headers }),
      env,
      ctx,
    );
    for (const header of response.headers.getSetCookie()) {
      const match = /^([^=]+)=([^;]*)/u.exec(header);
      if (!match) continue;
      if (match[2]) cookies.set(match[1]!, match[2]);
      else cookies.delete(match[1]!);
    }
    return response;
  };
  const form = (data: Record<string, string>) => ({
    method: 'POST',
    headers: { origin },
    body: new URLSearchParams(data),
  });

  let revoked = false;
  const remote = spyOn(globalThis, 'fetch').mockImplementation(
    Object.assign(
      async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(String(input));
        if (url.hostname === 'access.test') {
          expect(new Headers(init?.headers).has('x-vercel-protection-bypass')).toBe(false);
          return url.pathname === '/token'
            ? Response.json({ access_token: 'cloudflare-access-token' })
            : Response.json({ sub: 'operator-id' });
        }
        expect(url.hostname).toBe('control-api.test');
        expect(new Headers(init?.headers).get('authorization')).toBe('Bearer bridge-only');
        expect(new Headers(init?.headers).get('x-vercel-protection-bypass')).toBe(
          'automation-only',
        );
        if (url.pathname.endsWith('/catalog'))
          return Response.json([
            {
              provider: 'cloudflare',
              capability: 'storage',
              accounts: [{ id: 'id-one', label: 'personal' }],
            },
          ]);
        if (url.pathname.endsWith('/grants')) {
          expect(JSON.parse(String(init?.body))).toMatchObject({
            subject: 'operator-id',
            clientName: 'Test client',
            level: 'read',
            services: [
              { provider: 'cloudflare', capability: 'storage', fullAccounts: true, accountIds: [] },
            ],
          });
          return Response.json({ id: 'approved-grant' });
        }
        if (url.pathname.endsWith('/grants/approved-grant'))
          return Response.json({ active: !revoked }, { status: revoked ? 403 : 200 });
        expect(url.pathname).toBe('/mcp-access/invoke');
        expect(JSON.parse(String(init?.body))).toMatchObject({
          grantId: 'approved-grant',
          tool: 'providers',
        });
        return Response.json([]);
      },
      { preconnect: globalThis.fetch.preconnect },
    ),
  );
  try {
    expect((await call('/mcp')).status).toBe(401);
    const registration = await call('/oauth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Test client',
        redirect_uris: [redirect],
        token_endpoint_auth_method: 'none',
      }),
    });
    expect(registration.status).toBe(201);
    const { client_id: clientId } = (await registration.json()) as { client_id: string };
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirect,
      state: 'mcp-client-state',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      scope: 'control:mcp',
      resource,
    });
    const login = await handle(await call(`/authorize?${params}`));
    expect(login.page).toContain('Sign in with Cloudflare Access');
    expect(login.page).not.toContain('personal');
    const access = await call('/authorize', form({ handle: login.handle, decision: 'login' }));
    expect(access.status).toBe(302);
    const state = new URL(access.headers.get('location')!).searchParams.get('state');
    const consent = await handle(await call(`/callback?code=cloudflare-code&state=${state}`));
    expect(consent.page).toContain('Full accounts');
    expect(consent.page).toContain('personal');
    const approval = form({
      handle: consent.handle,
      decision: 'approve',
      level: 'read',
      'cloudflare:storage': '*',
    });
    const complete = await call('/authorize', approval);
    expect(complete.status).toBe(302);
    const callback = new URL(complete.headers.get('location')!);
    expect(callback.searchParams.get('state')).toBe('mcp-client-state');
    const code = callback.searchParams.get('code');
    expect(code).toBeString();
    const tokens = await call(
      '/oauth/token',
      form({
        grant_type: 'authorization_code',
        code: code!,
        code_verifier: verifier,
        client_id: clientId,
        redirect_uri: redirect,
        resource,
      }),
    );
    expect(tokens.status).toBe(200);
    const { access_token: token } = (await tokens.json()) as { access_token: string };
    const providers = await call('/mcp', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'providers', arguments: {} },
      }),
    });
    expect(providers.status).toBe(200);
    expect(await providers.json()).toMatchObject({
      id: 1,
      result: { content: [{ type: 'text', text: '[]' }] },
    });
    revoked = true;
    expect((await call('/mcp', { headers: { authorization: `Bearer ${token}` } })).status).toBe(
      401,
    );
    expect((await call('/authorize', approval)).status).toBe(401);
  } finally {
    remote.mockRestore();
    await Promise.all(pending);
  }
});
