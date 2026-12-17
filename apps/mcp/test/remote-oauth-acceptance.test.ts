import { expect, mock, spyOn, test } from 'bun:test';

function MockEntrypoint() {}
mock.module('cloudflare:workers', () => ({ WorkerEntrypoint: MockEntrypoint }));
const { default: worker } = await import('../src/remote/worker');

// End-to-end acceptance for the remote MCP OAuth ingress: discovery, consent,
// token audience, the Read/Write/Full scope matrix with selected Account IDs
// and full-accounts consent, refresh (reissue), and rejection of a token from
// before the reissue or from another service origin.

const origin = 'https://control-mcp.test';
const previous = 'https://control-mcp.hub.test';
const redirect = 'http://127.0.0.1:49123/callback';
const verifier = 'test-pkce-verifier-must-be-at-least-43-characters';
const challenge = Buffer.from(
  await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
).toString('base64url');

type Json = Record<string, unknown>;
type Service = {
  provider: string;
  capability: string;
  accounts: { id: string; label: string }[];
};
type Grant = { id: string; body: Json; active: boolean };
type Recorded = { path: string; body?: Json };
type Env = Parameters<typeof worker.fetch>[1];

const catalog: Service[] = [
  {
    provider: 'cloudflare',
    capability: 'storage',
    accounts: [
      { id: 'id-one', label: 'personal' },
      { id: 'id-two', label: 'team' },
    ],
  },
  {
    provider: 'firecrawl',
    capability: 'search',
    accounts: [{ id: 'id-three', label: 'main' }],
  },
];

/** One Control API and OAuth KV behind every service origin in the test. */
function arena() {
  const values = new Map<string, string>();
  const grants = new Map<string, Grant>();
  const recorded: Recorded[] = [];
  let nextGrant = 1;

  const kv = {
    get: async (key: string, type?: string | { type?: string }) => {
      const value = values.get(key);
      if (value === undefined) return null;
      return (typeof type === 'string' ? type : type?.type) === 'json' ? JSON.parse(value) : value;
    },
    put: async (key: string, value: string) => {
      values.set(key, value);
    },
    delete: async (key: string) => {
      values.delete(key);
    },
    // Cloudflare KV lists by prefix; the OAuth provider uses it to retire the
    // grants a client already has when it authorizes again.
    list: async ({ prefix }: { prefix: string }) => ({
      keys: [...values.keys()].filter((key) => key.startsWith(prefix)).map((name) => ({ name })),
      list_complete: true,
    }),
  };
  const env: Env = {
    PUBLIC_URL: origin,
    CONTROL_API_URL: 'https://control-api.test',
    CONTROL_MCP_BRIDGE_TOKEN: 'bridge-only',
    VERCEL_AUTOMATION_BYPASS_SECRET: 'automation-only',
    ACCESS_CLIENT_ID: 'cloudflare-client',
    ACCESS_CLIENT_SECRET: 'cloudflare-secret',
    ACCESS_AUTHORIZATION_URL: 'https://access.test/authorize',
    ACCESS_TOKEN_URL: 'https://access.test/token',
    ACCESS_USERINFO_URL: 'https://access.test/userinfo',
    // The declared Worker type names only the methods the handler calls; the
    // real binding is a full KV namespace, including list.
    OAUTH_KV: kv as Env['OAUTH_KV'],
  };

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
        const body = init?.body === undefined ? undefined : (JSON.parse(String(init.body)) as Json);
        recorded.push({ path: url.pathname, body });
        if (url.pathname.endsWith('/catalog')) return Response.json(catalog);
        if (url.pathname.endsWith('/grants') && init?.method === 'POST') {
          const id = `grant-${nextGrant++}`;
          grants.set(id, { id, body: body!, active: true });
          return Response.json({ id });
        }
        const match = /\/grants\/([^/]+)$/u.exec(url.pathname);
        if (match) {
          const grant = grants.get(decodeURIComponent(match[1]!));
          return grant?.active
            ? Response.json({ active: true })
            : Response.json({ message: 'MCP authorization has been revoked' }, { status: 403 });
        }
        if (url.pathname.endsWith('/invoke')) return Response.json([]);
        return Response.json({ message: 'Unknown bridge route' }, { status: 404 });
      },
      { preconnect: globalThis.fetch.preconnect },
    ),
  );

  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(result: Promise<unknown>) {
      pending.push(result);
    },
  } as Parameters<typeof worker.fetch>[2];

  /** A browser-shaped client for one service origin, with its own cookie jar. */
  function browser(publicUrl = origin) {
    const cookies = new Map<string, string>();
    const call = async (path: string, options?: RequestInit) => {
      const headers = new Headers(options?.headers);
      if (cookies.size)
        headers.set('cookie', [...cookies].map(([key, value]) => `${key}=${value}`).join('; '));
      const response = await worker.fetch(
        new Request(new URL(path, publicUrl).href, { ...options, headers }),
        { ...env, PUBLIC_URL: publicUrl },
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
    return { call };
  }

  const form = (data: Record<string, string>) => ({
    method: 'POST',
    headers: { origin },
    body: new URLSearchParams(data),
  });

  const handleOf = async (response: Response) => {
    const page = await response.text();
    const handle = /name="handle" value="([^"]+)"/u.exec(page)?.[1] ?? '';
    expect(handle).not.toBe('');
    return { page, handle };
  };

  return {
    env,
    values,
    grants,
    recorded,
    remote,
    browser,
    form,
    handleOf,
    async finish() {
      remote.mockRestore();
      await Promise.all(pending);
    },
  };
}

async function register(client: ReturnType<ReturnType<typeof arena>['browser']>) {
  const response = await client.call('/oauth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Test client',
      redirect_uris: [redirect],
      token_endpoint_auth_method: 'none',
    }),
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as { client_id: string }).client_id;
}

function authorizePath(clientId: string, resource: string) {
  return `/authorize?${new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirect,
    state: 'mcp-client-state',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    scope: 'control:mcp',
    resource,
  })}`;
}

/** Register, sign in through the Access stand-in, and stop at the consent page. */
async function signInAt(
  client: ReturnType<ReturnType<typeof arena>['browser']>,
  publicUrl: string,
) {
  const clientId = await register(client);
  const login = await client.call(authorizePath(clientId, `${publicUrl}/mcp`));
  expect(login.status).toBe(200);
  const start = await arenaHandle(login);
  const access = await client.call('/authorize', {
    method: 'POST',
    headers: { origin: publicUrl },
    body: new URLSearchParams({ handle: start, decision: 'login' }),
  });
  expect(access.status).toBe(302);
  const state = new URL(access.headers.get('location')!).searchParams.get('state');
  const consent = await client.call(`/callback?code=cloudflare-code&state=${state}`);
  expect(consent.status).toBe(200);
  return { clientId, consent: await arenaHandle(consent) };
}

const arenaHandle = async (response: Response) => {
  const page = await response.text();
  const handle = /name="handle" value="([^"]+)"/u.exec(page)?.[1] ?? '';
  expect(handle).not.toBe('');
  return handle;
};

test('discovery advertises the MCP resource and its authorization server', async () => {
  const world = arena();
  try {
    const client = world.browser();
    const challenge = await client.call('/mcp');
    expect(challenge.status).toBe(401);
    expect(challenge.headers.get('www-authenticate')).toContain(
      `${origin}/.well-known/oauth-protected-resource/mcp`,
    );

    const resource = await client.call('/.well-known/oauth-protected-resource/mcp');
    expect(resource.status).toBe(200);
    expect(await resource.json()).toMatchObject({
      resource: `${origin}/mcp`,
      authorization_servers: [origin],
      bearer_methods_supported: ['header'],
    });

    const server = await client.call('/.well-known/oauth-authorization-server');
    expect(server.status).toBe(200);
    expect(await server.json()).toMatchObject({
      issuer: origin,
      authorization_endpoint: `${origin}/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      registration_endpoint: `${origin}/oauth/register`,
      scopes_supported: ['control:mcp'],
      code_challenge_methods_supported: ['S256'],
    });
  } finally {
    await world.finish();
  }
});

test('consent issues a scoped token, and a reissued token rejects the old refresh token', async () => {
  const world = arena();
  try {
    const client = world.browser();
    const { clientId, consent } = await signInAt(client, origin);
    const approval = await client.call(
      '/authorize',
      world.form({
        handle: consent,
        decision: 'approve',
        level: 'read',
        'cloudflare:storage': '*',
      }),
    );
    expect(approval.status).toBe(302);
    const callback = new URL(approval.headers.get('location')!);
    expect(callback.searchParams.get('state')).toBe('mcp-client-state');
    const code = callback.searchParams.get('code');
    expect(code).toBeString();

    const tokens = await client.call(
      '/oauth/token',
      world.form({
        grant_type: 'authorization_code',
        code: code!,
        code_verifier: verifier,
        client_id: clientId,
        redirect_uri: redirect,
        resource: `${origin}/mcp`,
      }),
    );
    expect(tokens.status).toBe(200);
    const issued = (await tokens.json()) as {
      access_token: string;
      refresh_token: string;
      scope: string;
    };
    expect(issued.scope).toBe('control:mcp');

    const call = await client.call('/mcp', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${issued.access_token}`,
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
    expect(call.status).toBe(200);

    const refresh = (refreshToken: string) =>
      client.call(
        '/oauth/token',
        world.form({
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id: clientId,
        }),
      );
    const rotate = async (token: string) => {
      const response = await refresh(token);
      expect(response.status).toBe(200);
      return ((await response.json()) as { refresh_token: string }).refresh_token;
    };
    const first = await rotate(issued.refresh_token);
    const second = await rotate(first);
    const third = await rotate(second);
    expect(third).not.toBe(second);
    // Each use rotates the token and invalidates the one before it: a
    // reissued grant rejects the token from before the reissue.
    expect((await refresh(issued.refresh_token)).status).toBe(400);
    expect((await refresh(first)).status).toBe(400);
  } finally {
    await world.finish();
  }
});

test('a token is bound to its service origin and a token from another origin is rejected', async () => {
  const world = arena();
  try {
    // A token minted for the previous service origin, sharing the OAuth KV.
    const old = world.browser(previous);
    const signedIn = await signInAt(old, previous);
    const approval = await old.call('/authorize', {
      method: 'POST',
      headers: { origin: previous },
      body: new URLSearchParams({
        handle: signedIn.consent,
        decision: 'approve',
        level: 'read',
        'cloudflare:storage': '*',
      }),
    });
    expect(approval.status).toBe(302);
    const code = new URL(approval.headers.get('location')!).searchParams.get('code');
    const tokens = await old.call('/oauth/token', {
      method: 'POST',
      headers: { origin: previous },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: code!,
        code_verifier: verifier,
        client_id: signedIn.clientId,
        redirect_uri: redirect,
        resource: `${previous}/mcp`,
      }),
    });
    expect(tokens.status).toBe(200);
    const { access_token: oldToken } = (await tokens.json()) as { access_token: string };

    const atOld = await old.call('/mcp', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${oldToken}`,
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
    expect(atOld.status).toBe(200);

    const atNew = await world.browser().call('/mcp', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${oldToken}`,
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
    expect(atNew.status).toBe(401);

    // The wrong resource is refused at authorize and at the token endpoint.
    const client = world.browser();
    const clientId = await register(client);
    const foreign = await client.call(authorizePath(clientId, `${previous}/mcp`));
    expect(foreign.status).toBe(302);
    expect(new URL(foreign.headers.get('location')!).searchParams.get('error')).toBeTruthy();
    const wrong = await client.call(
      '/oauth/token',
      world.form({
        grant_type: 'authorization_code',
        code: 'anything',
        code_verifier: verifier,
        client_id: clientId,
        redirect_uri: redirect,
        resource: `${previous}/mcp`,
      }),
    );
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toMatchObject({ error: 'invalid_target' });
  } finally {
    await world.finish();
  }
});

test('Read, Write and Full consent each record their level, services and account scope', async () => {
  const world = arena();
  try {
    const client = world.browser();
    const cases: { level: string; selection: Record<string, string>; expected: Json[] }[] = [
      {
        level: 'read',
        selection: { 'cloudflare:storage': 'id-one' },
        expected: [
          {
            provider: 'cloudflare',
            capability: 'storage',
            fullAccounts: false,
            accountIds: ['id-one'],
          },
        ],
      },
      {
        level: 'write',
        selection: { 'firecrawl:search': 'id-three' },
        expected: [
          {
            provider: 'firecrawl',
            capability: 'search',
            fullAccounts: false,
            accountIds: ['id-three'],
          },
        ],
      },
      {
        level: 'full',
        selection: { 'cloudflare:storage': '*' },
        expected: [
          { provider: 'cloudflare', capability: 'storage', fullAccounts: true, accountIds: [] },
        ],
      },
    ];
    for (const entry of cases) {
      const { consent } = await signInAt(client, origin);
      const approval = await client.call(
        '/authorize',
        world.form({
          handle: consent,
          decision: 'approve',
          level: entry.level,
          ...entry.selection,
        }),
      );
      expect(approval.status).toBe(302);
      const grant = [...world.grants.values()].at(-1)!;
      expect(grant.body).toMatchObject({
        subject: 'operator-id',
        level: entry.level,
        services: entry.expected,
      });
    }
    // Only the selected service is recorded, never the whole directory.
    expect(
      [...world.grants.values()].every((grant) => (grant.body.services as Json[]).length === 1),
    ).toBe(true);
  } finally {
    await world.finish();
  }
});
