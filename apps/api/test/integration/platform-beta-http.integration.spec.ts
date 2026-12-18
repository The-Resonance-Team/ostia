import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomBytes, randomUUID } from 'node:crypto';
import request from 'supertest';
import { EnvKeyring } from '../../src/platform/credentials/keyring';
import { SqlDatabase } from '../../src/platform/database';
import { FixtureIdentityProvider } from '../../src/platform/identity/identity-provider';
import { PlatformIngressMiddleware } from '../../src/platform/identity/platform-ingress.middleware';
import { PlatformModule } from '../../src/platform/http/platform.module';
import type { PlatformConfig } from '../../src/platform/platform-config';
import { WorkspaceStore } from '../../src/platform/workspaces/workspace-store';
import { createTestDatabase, type TestDatabase } from '../support/postgres-platform';

const url = process.env.DATABASE_URL;
const APEX = 'ostia.test';
const ADMIN_TOKEN = 'test-beta-admin-token';

const config: PlatformConfig = {
  baseDomain: APEX,
  publicScheme: 'http',
  trustProxy: false,
  secureCookies: true,
  sessionTtlSeconds: 3600,
  identitySessionTtlSeconds: 300,
  handoffTtlSeconds: 60,
  authFixture: true,
  betaAdminToken: ADMIN_TOKEN,
  accountRetentionDays: 30,
  exportTtlSeconds: 3600,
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

describe.skipIf(!url)('Beta and account data endpoints over HTTP', () => {
  let db: TestDatabase;
  let app: INestApplication;
  let setup: SqlDatabase;
  let workspaces: WorkspaceStore;

  const server = () => app.getHttpServer();
  const admin = (call: request.Test) => call.set('Authorization', `Bearer ${ADMIN_TOKEN}`);

  beforeAll(async () => {
    db = await createTestDatabase(url!);
    await db.applyMigrations();
    setup = new SqlDatabase(db.url);
    workspaces = new WorkspaceStore(setup, APEX);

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

  beforeEach(async () => {
    // Every test starts with an empty abuse budget.
    await db.sql.unsafe('DELETE FROM abuse_limit_counters');
  });

  /** Starts the ADR 0022 flow on the apex and returns the callback request. */
  async function start(email?: string, invite?: string) {
    const query: Record<string, string> = {};
    if (email) query.email = email;
    if (invite) query.invite = invite;
    const start = await request(server()).get('/auth/sign-in').query(query).set('Host', APEX);
    expect(start.status).toBe(302);
    const identityCookie = cookie(start.headers as Headers, 'ostia_identity');
    expect(identityCookie).toBeDefined();
    const callback = await request(server())
      .get(start.headers.location!)
      .set('Host', APEX)
      .set('Cookie', identityCookie!);
    return { start, callback };
  }

  /** Runs the whole flow and returns the tenant session. */
  async function signIn(email?: string, invite?: string) {
    const { callback } = await start(email, invite);
    expect(callback.status).toBe(302);
    const handoff = new URL(callback.headers.location!);
    const exchange = await request(server())
      .get(handoff.pathname + handoff.search)
      .set('Host', handoff.host);
    expect(exchange.status).toBe(302);
    return {
      handoff,
      exchange,
      sessionCookie: cookie(exchange.headers as Headers, 'ostia_session'),
    };
  }

  test('a non-invited identity is refused and not created', async () => {
    const { callback } = await start('stranger@example.test');
    expect(callback.status).toBe(403);
    const rows = await db.sql.unsafe('SELECT 1 FROM users WHERE email = $1', [
      'stranger@example.test',
    ]);
    expect(rows).toHaveLength(0);
  });

  test('the admin surface requires its bearer token', async () => {
    await request(server()).get('/beta/admin/invites').set('Host', APEX).expect(401);
    await request(server())
      .get('/beta/admin/invites')
      .set('Host', APEX)
      .set('Authorization', 'Bearer not-the-token')
      .expect(401);
    await admin(request(server()).get('/beta/admin/invites')).set('Host', APEX).expect(200);
  });

  test('an invited identity signs in, and the invite admits only its email', async () => {
    const created = await admin(request(server()).post('/beta/admin/invites'))
      .set('Host', APEX)
      .send({ email: 'invited@example.test', note: 'http test' });
    expect(created.status).toBe(201);
    expect(created.body.token.startsWith('ostia_beta_')).toBe(true);
    expect(created.body.invite.email).toBe('invited@example.test');

    const invited = await signIn(undefined, created.body.token as string);
    expect(invited.handoff.host).toBe('personal-workspace.ostia.test');
    const current = await request(server())
      .get('/workspace/current')
      .set('Host', invited.handoff.host)
      .set('Cookie', invited.sessionCookie!)
      .expect(200);
    expect(current.body).toMatchObject({ principal: { kind: 'operator_user', role: 'owner' } });

    // The token is spent: a second sign-in link with it is refused.
    await request(server())
      .get('/auth/sign-in')
      .query({ email: 'other@example.test', invite: created.body.token })
      .set('Host', APEX)
      .expect(400);
  });

  test('an administrator can provision a known identity', async () => {
    const provisioned = await admin(request(server()).post('/beta/admin/provision'))
      .set('Host', APEX)
      .send({
        issuer: 'https://idp.ostia.test',
        subject: 'provisioned@example.test',
        email: 'provisioned@example.test',
        workspaceName: 'Provisioned Workspace',
      });
    expect(provisioned.status).toBe(201);
    expect(provisioned.body.slug).toBe('provisioned-workspace');
    const session = await signIn('provisioned@example.test');
    expect(session.handoff.host).toBe('provisioned-workspace.ostia.test');
  });

  test('an export is owner-scoped, verifiable and rate limited; deletion stops routing', async () => {
    const alpha = await workspaces.onboard({
      identity: {
        issuer: 'https://idp.ostia.test',
        subject: 'alpha@example.test',
        email: 'alpha@example.test',
      },
      workspaceName: 'Alpha',
    });
    const session = await signIn('alpha@example.test');
    const host = alpha.host;

    const profile = await request(server())
      .get('/account')
      .set('Host', host)
      .set('Cookie', session.sessionCookie!)
      .expect(200);
    expect(profile.body).toMatchObject({
      user: { email: 'alpha@example.test' },
      beta: { plan: 'free-beta', retentionDays: 30 },
    });

    const exported = await request(server())
      .post('/account/export')
      .set('Host', host)
      .set('Cookie', session.sessionCookie!)
      .expect(201);
    const record = exported.body as { id: string; checksum: string };
    const read = await request(server())
      .get(`/account/exports/${record.id}`)
      .set('Host', host)
      .set('Cookie', session.sessionCookie!)
      .expect(200);
    expect(read.body.document.format).toBe('ostia.account-export');

    // An export id that is not the requester's is a 404, not an internal error.
    await request(server())
      .get(`/account/exports/${randomUUID()}`)
      .set('Host', host)
      .set('Cookie', session.sessionCookie!)
      .expect(404);

    // Four more fit the five-request budget; the sixth is a 429 with retry.
    for (let index = 0; index < 4; index += 1) {
      await request(server())
        .post('/account/export')
        .set('Host', host)
        .set('Cookie', session.sessionCookie!)
        .expect(201);
    }
    const limited = await request(server())
      .post('/account/export')
      .set('Host', host)
      .set('Cookie', session.sessionCookie!)
      .expect(429);
    expect(limited.body).toMatchObject({ operation: 'account.export' });
    expect(limited.body.retryAfterSeconds).toBeGreaterThan(0);

    const deletion = await request(server())
      .delete('/account')
      .set('Host', host)
      .set('Cookie', session.sessionCookie!)
      .send({ confirm: 'delete' })
      .expect(200);
    expect(deletion.body.purgeAfter).toBeTruthy();
    expect(deletion.body.workspacesMarked).toEqual(['alpha']);

    // Routing and the session stop immediately; the data is not purged yet.
    await request(server()).get('/').set('Host', host).expect(404);
    // The host itself no longer resolves, so even a stale cookie gets a 404.
    await request(server())
      .get('/account')
      .set('Host', host)
      .set('Cookie', session.sessionCookie!)
      .expect(404);
    const kept = await db.sql.unsafe('SELECT deleted_at FROM workspaces WHERE id = $1', [
      alpha.workspaceId,
    ]);
    expect(kept[0]!.deleted_at).not.toBeNull();
  });

  test('a shared Workspace owner gets a 409 before deletion', async () => {
    const owner = await workspaces.onboard({
      identity: {
        issuer: 'https://idp.ostia.test',
        subject: 'shared-owner@example.test',
        email: 'shared-owner@example.test',
      },
      workspaceName: 'Shared Workspace',
    });
    const member = await workspaces.onboard({
      identity: {
        issuer: 'https://idp.ostia.test',
        subject: 'shared-member@example.test',
        email: 'shared-member@example.test',
      },
      workspaceName: 'Member Workspace',
    });
    await db.withWorkspace(owner.workspaceId, (tenant) =>
      tenant.unsafe(
        `INSERT INTO workspace_memberships (workspace_id, user_id, role)
         VALUES ($1, $2, 'member')`,
        [owner.workspaceId, member.userId],
      ),
    );
    const session = await signIn('shared-owner@example.test');
    const blocked = await request(server())
      .delete('/account')
      .set('Host', owner.host)
      .set('Cookie', session.sessionCookie!)
      .send({ confirm: 'delete' })
      .expect(409);
    expect(blocked.body.message).toContain('shared-workspace');
  });
});
