import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { EnvKeyring } from '../../src/platform/credentials/keyring';
import { SqlDatabase } from '../../src/platform/database';
import { FixtureIdentityProvider } from '../../src/platform/identity/identity-provider';
import { PlatformIngressMiddleware } from '../../src/platform/identity/platform-ingress.middleware';
import { PrincipalStore } from '../../src/platform/identity/principal-store';
import { PlatformModule } from '../../src/platform/http/platform.module';
import type { PlatformConfig } from '../../src/platform/platform-config';
import { WorkspaceStore } from '../../src/platform/workspaces/workspace-store';
import { ProxyModule } from '../../src/proxy/proxy.module';
import { createTestDatabase, type TestDatabase } from '../support/postgres-platform';

const url = process.env.DATABASE_URL;
const APEX = 'ostia.test';
const ALPHA = 'alpha.ostia.test';
const BETA = 'beta.ostia.test';
const STATUS_TOKEN = 'integration-status-token';

const config: PlatformConfig = {
  baseDomain: APEX,
  publicScheme: 'http',
  trustProxy: false,
  secureCookies: true,
  sessionTtlSeconds: 3600,
  identitySessionTtlSeconds: 300,
  handoffTtlSeconds: 60,
  authFixture: true,
};

type Headers = Record<string, unknown>;

function cookies(headers: Headers): string[] {
  const value = headers['set-cookie'];
  if (Array.isArray(value))
    return value.filter((entry): entry is string => typeof entry === 'string');
  return typeof value === 'string' ? [value] : [];
}

function cookie(headers: Headers, name: string): string | undefined {
  return cookies(headers)
    .find((entry) => entry.startsWith(`${name}=`))
    ?.split(';')[0];
}

describe.skipIf(!url)('Proxy status is scoped to the Workspace', () => {
  let db: TestDatabase;
  let app: INestApplication;
  let setup: SqlDatabase;
  let workspaces: WorkspaceStore;
  let principals: PrincipalStore;
  let alphaWorkspaceId: string;
  let fakeStatus: ReturnType<typeof Bun.serve>;
  let statusRequests: Array<{ token: string | null }>;
  let previousUrl: string | undefined;
  let previousToken: string | undefined;

  const server = () => app.getHttpServer();

  beforeAll(async () => {
    db = await createTestDatabase(url!);
    await db.applyMigrations();
    setup = new SqlDatabase(db.url);
    workspaces = new WorkspaceStore(setup, APEX);
    principals = new PrincipalStore(setup);
    const alpha = await workspaces.onboard({
      identity: {
        issuer: 'https://idp.ostia.test',
        subject: 'alpha@example.test',
        email: 'alpha@example.test',
      },
      workspaceName: 'Alpha',
    });
    await workspaces.onboard({
      identity: {
        issuer: 'https://idp.ostia.test',
        subject: 'beta@example.test',
        email: 'beta@example.test',
      },
      workspaceName: 'Beta',
    });
    alphaWorkspaceId = alpha.workspaceId;

    statusRequests = [];
    // Stands in for the data-plane proxy: it only answers with the deployment token.
    fakeStatus = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(incoming) {
        const token = incoming.headers.get('x-proxy-status-token');
        statusRequests.push({ token });
        if (token !== STATUS_TOKEN) return new Response('Unauthorized', { status: 401 });
        return Response.json({
          activeConnections: 1,
          totalConnections: 3,
          bytesFromClient: 100,
          bytesToClient: 200,
          lastError: null,
          target: 'mysql.internal:3306',
          uptimeSeconds: 42,
        });
      },
    });
    previousUrl = process.env.PROXY_STATUS_URL;
    previousToken = process.env.PROXY_STATUS_TOKEN;
    process.env.PROXY_STATUS_URL = `http://127.0.0.1:${fakeStatus.port}/proxy/status`;
    process.env.PROXY_STATUS_TOKEN = STATUS_TOKEN;

    const moduleRef = await Test.createTestingModule({
      imports: [
        PlatformModule.forRoot({
          config,
          databaseUrl: db.url,
          keyring: new EnvKeyring(new Map([['v1', randomBytes(32)]]), 'v1'),
          identityProvider: new FixtureIdentityProvider(),
        }),
        ProxyModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    const ingress = app.get(PlatformIngressMiddleware);
    app.use(
      (
        req: Parameters<PlatformIngressMiddleware['use']>[0],
        res: Parameters<PlatformIngressMiddleware['use']>[1],
        next: Parameters<PlatformIngressMiddleware['use']>[2],
      ) => {
        void ingress.use(req, res, next);
      },
    );
    await app.init();
  }, 120_000);

  afterAll(async () => {
    if (previousUrl === undefined) delete process.env.PROXY_STATUS_URL;
    else process.env.PROXY_STATUS_URL = previousUrl;
    if (previousToken === undefined) delete process.env.PROXY_STATUS_TOKEN;
    else process.env.PROXY_STATUS_TOKEN = previousToken;
    fakeStatus?.stop(true);
    await app?.close();
    await setup?.close();
    await db?.drop();
  }, 60_000);

  /** Starts the ADR 0022 flow and stops at the tenant handoff URL. */
  async function startFlow(email: string) {
    const start = await request(server())
      .get('/auth/sign-in')
      .query({ email })
      .set('Host', APEX)
      .expect(302);
    const identityCookie = cookie(start.headers as Headers, 'ostia_identity');
    expect(identityCookie).toBeDefined();
    const callback = await request(server())
      .get(start.headers.location!)
      .set('Host', APEX)
      .set('Cookie', identityCookie!)
      .expect(302);
    return new URL(callback.headers.location!);
  }

  /** Runs the whole flow and returns the tenant session cookie. */
  async function signIn(email: string): Promise<string> {
    const handoff = await startFlow(email);
    const exchange = await request(server())
      .get(handoff.pathname + handoff.search)
      .set('Host', handoff.host)
      .expect(302);
    return cookie(exchange.headers as Headers, 'ostia_session')!;
  }

  test('anonymous callers cannot read the proxy status', async () => {
    await request(server()).get('/proxy/status').set('Host', ALPHA).expect(401);
    await request(server()).get('/proxy/status').set('Host', APEX).expect(404);
    await request(server()).get('/proxy/status').set('Host', 'evil.example').expect(404);
  });

  test('the signed-in operator sees the status named for their Workspace', async () => {
    const session = await signIn('alpha@example.test');
    const response = await request(server())
      .get('/proxy/status')
      .set('Host', ALPHA)
      .set('Cookie', session)
      .expect(200);
    expect(response.body).toMatchObject({
      workspace: { id: alphaWorkspaceId, slug: 'alpha' },
      activeConnections: 1,
      totalConnections: 3,
      target: 'mysql.internal:3306',
      lastError: null,
    });
    expect(response.headers['cache-control']).toBe('private, no-store');
    // The API, not the browser, carries the deployment token to the proxy.
    expect(statusRequests.at(-1)).toEqual({ token: STATUS_TOKEN });
  });

  test('a session from one Workspace is rejected at another host', async () => {
    const session = await signIn('alpha@example.test');
    await request(server())
      .get('/proxy/status')
      .set('Host', BETA)
      .set('Cookie', session)
      .expect(401);
  });

  test('each Workspace resolves its own status view', async () => {
    const alpha = await signIn('alpha@example.test');
    const beta = await signIn('beta@example.test');
    const alphaView = await request(server())
      .get('/proxy/status')
      .set('Host', ALPHA)
      .set('Cookie', alpha)
      .expect(200);
    const betaView = await request(server())
      .get('/proxy/status')
      .set('Host', BETA)
      .set('Cookie', beta)
      .expect(200);
    expect(alphaView.body.workspace.slug).toBe('alpha');
    expect(betaView.body.workspace.slug).toBe('beta');
  });

  test('machine principals cannot read the operator-only status', async () => {
    const key = await principals.createGatewayKey({
      workspaceId: alphaWorkspaceId,
      label: 'proxy-status-check',
      scopes: ['read'],
    });
    await request(server())
      .get('/proxy/status')
      .set('Host', ALPHA)
      .set('Authorization', `Bearer ${key.token}`)
      .expect(401);
  });

  test('a status server that rejects the API token surfaces as 503', async () => {
    const session = await signIn('alpha@example.test');
    delete process.env.PROXY_STATUS_TOKEN;
    try {
      await request(server())
        .get('/proxy/status')
        .set('Host', ALPHA)
        .set('Cookie', session)
        .expect(503);
    } finally {
      process.env.PROXY_STATUS_TOKEN = STATUS_TOKEN;
    }
  });

  test('an unreachable proxy surfaces as 503 instead of a page error', async () => {
    const session = await signIn('alpha@example.test');
    const closed = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') });
    const port = closed.port;
    closed.stop(true);
    process.env.PROXY_STATUS_URL = `http://127.0.0.1:${port}/proxy/status`;
    try {
      await request(server())
        .get('/proxy/status')
        .set('Host', ALPHA)
        .set('Cookie', session)
        .expect(503);
    } finally {
      process.env.PROXY_STATUS_URL = `http://127.0.0.1:${fakeStatus.port}/proxy/status`;
    }
  });
});
