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
import { SessionStore } from '../../src/platform/identity/session-store';
import { PlatformModule } from '../../src/platform/http/platform.module';
import type { PlatformConfig } from '../../src/platform/platform-config';
import { WorkspaceStore } from '../../src/platform/workspaces/workspace-store';
import { createTestDatabase, type TestDatabase } from '../support/postgres-platform';

const url = process.env.DATABASE_URL;
const APEX = 'ostia.test';
const ALPHA = 'alpha.ostia.test';
const BETA = 'beta.ostia.test';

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

describe.skipIf(!url)('Ingress, sessions and principals over HTTP', () => {
  let db: TestDatabase;
  let app: INestApplication;
  let setup: SqlDatabase;
  let workspaces: WorkspaceStore;
  let sessions: SessionStore;
  let principals: PrincipalStore;
  let alphaWorkspaceId: string;
  let betaWorkspaceId: string;
  let alphaUserId: string;
  let betaUserId: string;

  const server = () => app.getHttpServer();

  beforeAll(async () => {
    db = await createTestDatabase(url!);
    await db.applyMigrations();
    setup = new SqlDatabase(db.url);
    workspaces = new WorkspaceStore(setup, APEX);
    sessions = new SessionStore(setup);
    principals = new PrincipalStore(setup);
    const alpha = await workspaces.onboard({
      identity: {
        issuer: 'https://idp.ostia.test',
        subject: 'alpha@example.test',
        email: 'alpha@example.test',
      },
      workspaceName: 'Alpha',
    });
    const beta = await workspaces.onboard({
      identity: {
        issuer: 'https://idp.ostia.test',
        subject: 'beta@example.test',
        email: 'beta@example.test',
      },
      workspaceName: 'Beta',
    });
    alphaWorkspaceId = alpha.workspaceId;
    betaWorkspaceId = beta.workspaceId;
    alphaUserId = alpha.userId;
    betaUserId = beta.userId;

    const moduleRef = await Test.createTestingModule({
      imports: [
        PlatformModule.forRoot({
          config,
          databaseUrl: db.url,
          keyring: new EnvKeyring(new Map([['v1', randomBytes(32)]]), 'v1'),
          identityProvider: new FixtureIdentityProvider(),
        }),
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
    await app?.close();
    await setup?.close();
    await db?.drop();
  }, 60_000);

  /** Starts the ADR 0022 flow and stops at the tenant handoff URL. */
  async function startFlow(email: string, returnTo?: string) {
    const query: Record<string, string> = { email };
    if (returnTo) query.returnTo = returnTo;
    const start = await request(server())
      .get('/auth/sign-in')
      .query(query)
      .set('Host', APEX)
      .expect(302);
    const identityCookie = cookie(start.headers as Headers, 'ostia_identity');
    expect(identityCookie).toBeDefined();
    const callback = await request(server())
      .get(start.headers.location!)
      .set('Host', APEX)
      .set('Cookie', identityCookie!)
      .expect(302);
    return { start, callback, handoff: new URL(callback.headers.location!) };
  }

  /** Runs the whole flow and returns the tenant session. */
  async function signIn(email: string, returnTo?: string) {
    const flow = await startFlow(email, returnTo);
    const exchange = await request(server())
      .get(flow.handoff.pathname + flow.handoff.search)
      .set('Host', flow.handoff.host)
      .expect(302);
    return {
      ...flow,
      exchange,
      sessionCookie: cookie(exchange.headers as Headers, 'ostia_session'),
    };
  }

  test('rejects a foreign host, an unknown tenant host and a tenant route on the apex', async () => {
    await request(server()).get('/workspace/current').set('Host', 'evil.example').expect(404);
    await request(server()).get('/workspace/current').set('Host', 'nope.ostia.test').expect(404);
    await request(server()).get('/workspace/current').set('Host', APEX).expect(404);
  });

  test('rejects an anonymous request to a tenant route', async () => {
    await request(server()).get('/workspace/current').set('Host', ALPHA).expect(401);
  });

  test('signs in on the apex and exchanges the handoff on the tenant host only', async () => {
    const flow = await signIn('alpha@example.test', '/settings');
    expect(flow.handoff.host).toBe(ALPHA);
    expect(flow.exchange.headers.location).toBe('/settings');

    const setCookie = cookies(flow.exchange.headers as Headers).find((entry) =>
      entry.startsWith('ostia_session='),
    )!;
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('Path=/');
    expect(setCookie).not.toContain('Domain=');
    // The apex callback never sets the tenant cookie.
    expect(cookie(flow.callback.headers as Headers, 'ostia_session')).toBeUndefined();

    const current = await request(server())
      .get('/workspace/current')
      .set('Host', ALPHA)
      .set('Cookie', flow.sessionCookie!)
      .expect(200);
    expect(current.body).toMatchObject({
      workspace: { id: alphaWorkspaceId, slug: 'alpha' },
      principal: { kind: 'operator_user', userId: alphaUserId, role: 'owner' },
    });
  });

  test('a session without membership is rejected', async () => {
    const { token } = await sessions.createSession({
      workspaceId: alphaWorkspaceId,
      userId: betaUserId,
      host: ALPHA,
      ttlSeconds: 60,
    });
    await request(server())
      .get('/workspace/current')
      .set('Host', ALPHA)
      .set('Cookie', `ostia_session=${token}`)
      .expect(403);
  });

  test('a session cookie from one Workspace is useless at another host', async () => {
    const flow = await signIn('alpha@example.test');
    await request(server())
      .get('/workspace/current')
      .set('Host', BETA)
      .set('Cookie', flow.sessionCookie!)
      .expect(401);
  });

  test('a gateway key of Workspace A is rejected at host B and accepted at A', async () => {
    const key = await principals.createGatewayKey({
      workspaceId: alphaWorkspaceId,
      label: 'test-gateway',
      scopes: ['read'],
    });
    await request(server())
      .get('/workspace/principal')
      .set('Host', BETA)
      .set('Authorization', `Bearer ${key.token}`)
      .expect(401);
    const accepted = await request(server())
      .get('/workspace/principal')
      .set('Host', ALPHA)
      .set('Authorization', `Bearer ${key.token}`)
      .expect(200);
    expect(accepted.body).toMatchObject({ kind: 'gateway_key', workspaceId: alphaWorkspaceId });
  });

  test('an MCP OAuth grant resolves as its own principal kind', async () => {
    const grant = await principals.createMcpGrant({
      workspaceId: betaWorkspaceId,
      clientId: 'test-mcp-client',
      subject: 'beta@example.test',
      scopes: ['read'],
      ttlSeconds: 60,
    });
    const accepted = await request(server())
      .get('/workspace/principal')
      .set('Host', BETA)
      .set('Authorization', `Bearer ${grant.token}`)
      .expect(200);
    expect(accepted.body).toMatchObject({ kind: 'mcp_oauth', workspaceId: betaWorkspaceId });
    await request(server())
      .get('/workspace/principal')
      .set('Host', ALPHA)
      .set('Authorization', `Bearer ${grant.token}`)
      .expect(401);
  });

  test('machine principals cannot use the operator-only surface', async () => {
    const key = await principals.createGatewayKey({
      workspaceId: alphaWorkspaceId,
      label: 'kind-check',
    });
    const grant = await principals.createMcpGrant({
      workspaceId: alphaWorkspaceId,
      clientId: 'kind-check',
      subject: 'alpha@example.test',
      ttlSeconds: 60,
    });
    for (const token of [key.token, grant.token]) {
      for (const route of ['/workspace/current', '/credentials']) {
        await request(server())
          .get(route)
          .set('Host', ALPHA)
          .set('Authorization', `Bearer ${token}`)
          .expect(401);
      }
    }
    // An unknown bearer prefix is refused, never treated as anonymous.
    await request(server())
      .get('/workspace/current')
      .set('Host', ALPHA)
      .set('Authorization', 'Bearer ostia_unknown_token')
      .expect(401);
  });

  test('an operator session resolves as its own principal kind', async () => {
    const flow = await signIn('alpha@example.test');
    const principal = await request(server())
      .get('/workspace/principal')
      .set('Host', ALPHA)
      .set('Cookie', flow.sessionCookie!)
      .expect(200);
    expect(principal.body).toMatchObject({
      kind: 'operator_user',
      workspaceId: alphaWorkspaceId,
      scopes: [],
    });
  });

  test('a callback hands off to the Workspace named by returnTo', async () => {
    const flow = await signIn('beta@example.test', 'https://beta.ostia.test/settings');
    expect(flow.handoff.host).toBe(BETA);
    expect(flow.exchange.headers.location).toBe('/settings');
  });

  test('a callback cannot hand off to a Workspace the user does not belong to', async () => {
    const start = await request(server())
      .get('/auth/sign-in')
      .query({ email: 'alpha@example.test', returnTo: 'https://beta.ostia.test/' })
      .set('Host', APEX)
      .expect(302);
    const identityCookie = cookie(start.headers as Headers, 'ostia_identity');
    await request(server())
      .get(start.headers.location!)
      .set('Host', APEX)
      .set('Cookie', identityCookie!)
      .expect(403);
  });

  test('rejects an open redirect target', async () => {
    await request(server())
      .get('/auth/sign-in')
      .query({ email: 'alpha@example.test', returnTo: 'https://evil.example/' })
      .set('Host', APEX)
      .expect(400);
  });

  test('rejects a callback whose state does not match', async () => {
    const start = await request(server())
      .get('/auth/sign-in')
      .query({ email: 'alpha@example.test' })
      .set('Host', APEX)
      .expect(302);
    const identityCookie = cookie(start.headers as Headers, 'ostia_identity');
    const location = new URL(start.headers.location!, 'http://' + APEX);
    location.searchParams.set('state', 'ostia_state_forged');
    await request(server())
      .get(location.pathname + location.search)
      .set('Host', APEX)
      .set('Cookie', identityCookie!)
      .expect(401);
  });

  test('a handoff code is single-use and bound to its host', async () => {
    const flow = await signIn('alpha@example.test');
    // The successful exchange already consumed the code: replay fails.
    await request(server())
      .get(flow.handoff.pathname + flow.handoff.search)
      .set('Host', ALPHA)
      .expect(401);

    const second = await startFlow('alpha@example.test');
    await request(server())
      .get(second.handoff.pathname + second.handoff.search)
      .set('Host', BETA)
      .expect(401);
    // A wrong-host attempt does not burn the code: the right host still works.
    await request(server())
      .get(second.handoff.pathname + second.handoff.search)
      .set('Host', ALPHA)
      .expect(302);
  });
});
