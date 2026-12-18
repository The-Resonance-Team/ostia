import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { AccountData, type AccountDataConfig } from '../../src/platform/account/account-data';
import { AbuseLimiter, ABUSE_LIMITS } from '../../src/platform/abuse/abuse-limits';
import { AuditLog } from '../../src/platform/audit/audit-log';
import {
  BetaAdmission,
  BetaAdmissionRequiredError,
  InvalidBetaInviteError,
} from '../../src/platform/beta/beta-admission';
import { SqlDatabase } from '../../src/platform/database';
import { QuotaAdmission } from '../../src/platform/quota/quota-admission';
import type { QuotaSnapshot } from '../../src/platform/quota/quota-contract';
import { WorkspaceStore } from '../../src/platform/workspaces/workspace-store';
import { createTestDatabase, type TestDatabase } from '../support/postgres-platform';

const url = process.env.DATABASE_URL;
const BASE_DOMAIN = 'ostia.test';
const ADMIN_EMAIL = 'admin@example.test';
const WORKSPACE_A = '11111111-1111-4111-8111-111111111111';
const WORKSPACE_B = '22222222-2222-4222-8222-222222222222';
const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const NOW = Date.parse('2026-12-18T08:00:00.000Z');
const FIXED_WINDOW = {
  kind: 'fixed' as const,
  startsAt: '2026-12-01T00:00:00.000Z',
  endsAt: '2027-01-01T00:00:00.000Z',
};
const ISSUER = 'https://idp.ostia.test';

const ACCOUNT_CONFIG: AccountDataConfig = {
  exportTtlSeconds: 3600,
  deletionRetentionDays: 30,
  auditRetentionDays: 365,
  exportRowLimit: 1000,
};

// The CI integration lane supplies a throwaway PostgreSQL; a local run
// without one skips instead of pretending to pass.
describe.skipIf(!url)('Beta operations against PostgreSQL', () => {
  let db: TestDatabase;
  let database: SqlDatabase;
  let audit: AuditLog;
  let beta: BetaAdmission;
  let workspaces: WorkspaceStore;
  let account: AccountData;
  let quota: QuotaAdmission;

  function snapshot(overrides: Partial<QuotaSnapshot> = {}): QuotaSnapshot {
    return {
      workspaceId: WORKSPACE_A,
      scope: 'firecrawl:search:team',
      metric: 'credits',
      unit: 'credits',
      window: FIXED_WINDOW,
      limit: 100,
      used: 0,
      observedAt: '2026-12-18T07:55:00.000Z',
      expiresAt: '2026-12-18T09:00:00.000Z',
      source: 'collector:firecrawl',
      revision: 'rev-1',
      ...overrides,
    };
  }

  beforeAll(async () => {
    db = await createTestDatabase(url!);
    await db.applyMigrations();
    await db.seed('0001_two_workspaces.sql');
    database = new SqlDatabase(db.url);
    audit = new AuditLog(database);
    beta = new BetaAdmission(database, {
      mode: 'invite',
      platformAdmins: [ADMIN_EMAIL],
      inviteTtlSeconds: 3600,
    });
    workspaces = new WorkspaceStore(database, BASE_DOMAIN, beta);
    account = new AccountData(database, audit, ACCOUNT_CONFIG);
    quota = new QuotaAdmission(
      database,
      audit,
      new AbuseLimiter({
        ...ABUSE_LIMITS,
        'quota.admit': {
          user: { limit: 2, windowSeconds: 60 },
          workspace: { limit: 100, windowSeconds: 60 },
        },
      }),
    );
  }, 120_000);

  afterAll(async () => {
    await database?.close();
    await db?.drop();
  }, 60_000);

  test('an invite admits exactly its email, once', async () => {
    const identity = {
      issuer: ISSUER,
      subject: 'invited-user',
      email: 'invited@example.test',
    };
    await expect(workspaces.onboard({ identity, workspaceName: 'Invited' })).rejects.toThrow(
      BetaAdmissionRequiredError,
    );
    // A refused onboarding leaves no user behind.
    const [before] = await db.sql.unsafe(
      'SELECT count(*)::int AS users FROM users WHERE email = $1',
      [identity.email],
    );
    expect(before.users).toBe(0);

    const { invite, token } = await beta.invite({ email: identity.email, invitedBy: USER_A });
    expect(invite.acceptedAt).toBeNull();
    expect(Date.parse(invite.expiresAt)).toBeGreaterThan(Date.now());

    // The token is bound to the invited email.
    await expect(
      workspaces.onboard({
        identity: { issuer: ISSUER, subject: 'someone-else', email: 'someone@example.test' },
        workspaceName: 'Someone',
        betaInviteToken: token,
      }),
    ).rejects.toThrow(InvalidBetaInviteError);

    const onboarded = await workspaces.onboard({
      identity,
      workspaceName: 'Invited',
      betaInviteToken: token,
    });
    expect(onboarded.created).toBe(true);
    const [accepted] = await db.sql.unsafe(
      'SELECT accepted_at, accepted_workspace_id FROM beta_invites WHERE id = $1',
      [invite.id],
    );
    expect(accepted.accepted_at).not.toBeNull();
    expect(accepted.accepted_workspace_id).toBe(onboarded.workspaceId);

    // An existing member onboards idempotently without another token.
    const again = await workspaces.onboard({ identity, workspaceName: 'Invited' });
    expect(again.workspaceId).toBe(onboarded.workspaceId);
    expect(again.created).toBe(false);

    // The consumed token is not reusable by another identity.
    await expect(
      workspaces.onboard({
        identity: { issuer: ISSUER, subject: 'reuser', email: 'reuser@example.test' },
        workspaceName: 'Reuser',
        betaInviteToken: token,
      }),
    ).rejects.toThrow(InvalidBetaInviteError);
  });

  test('a platform admin is provisioned without an invite', async () => {
    const onboarded = await workspaces.onboard({
      identity: { issuer: ISSUER, subject: 'admin-user', email: ADMIN_EMAIL },
      workspaceName: 'Admin Workspace',
    });
    expect(onboarded.created).toBe(true);
    expect(onboarded.role).toBe('owner');
  });

  test('abuse limits deny admission after the operation budget and are recorded', async () => {
    await quota.recordSnapshot(snapshot({ scope: 'abuse.budget', revision: 'abuse-1' }));
    const actor = { kind: 'operator_user' as const, id: USER_A };
    const attempt = (index: number) =>
      quota.admit(
        {
          workspaceId: WORKSPACE_A,
          scope: 'abuse.budget',
          metric: 'credits',
          unit: 'credits',
          window: FIXED_WINDOW,
          amount: 1,
          attemptId: `abuse-${index}`,
          now: NOW,
          operation: 'quota.admit',
        },
        actor,
      );

    expect((await attempt(1)).allowed).toBe(true);
    expect((await attempt(2)).allowed).toBe(true);
    const denied = await attempt(3);
    expect(denied.allowed).toBe(false);
    expect(denied.reason).toBe('abuse-limit');
    expect(denied.explanation.detail?.abuse).toMatchObject({
      operation: 'quota.admit',
      dimension: 'user',
      limit: 2,
      count: 2,
    });

    // A replay of an admitted attempt does not consume the budget again.
    expect((await attempt(1)).replayed).toBe(true);

    const counters = await db.withWorkspace(WORKSPACE_A, (tenant) =>
      tenant.unsafe<{ subject_kind: string; subject_id: string; count: number }>(
        `SELECT subject_kind, subject_id, count FROM abuse_limit_counters
          WHERE operation = 'quota.admit' ORDER BY subject_kind`,
      ),
    );
    expect(counters).toEqual([
      { subject_kind: 'user', subject_id: USER_A, count: 2 },
      { subject_kind: 'workspace', subject_id: WORKSPACE_A, count: 2 },
    ]);
  });

  test('an export carries metadata but never a credential value, and expires', async () => {
    await db.withWorkspace(WORKSPACE_A, (tenant) =>
      tenant.unsafe(
        `INSERT INTO credentials
           (id, workspace_id, provider, account, capability, field, key_version,
            wrapped_dek, nonce, auth_tag, ciphertext)
         VALUES (gen_random_uuid(), $1, 'firecrawl', 'default', 'search', 'api_key', 'v1',
                 decode('00', 'hex'), decode('00', 'hex'), decode('00', 'hex'), decode('736563726574', 'hex'))`,
        [WORKSPACE_A],
      ),
    );
    const summary = await account.createExport({
      workspaceId: WORKSPACE_A,
      requestedBy: USER_A,
      actor: { kind: 'operator_user', id: USER_A },
      now: NOW,
    });
    expect(summary.bytes).toBeGreaterThan(0);
    expect(summary.checksum).toMatch(/^[a-f0-9]{64}$/);

    const exported = await account.readExport({
      workspaceId: WORKSPACE_A,
      id: summary.id,
      now: NOW,
    });
    const credentials = exported?.document.credentials as Record<string, unknown>[];
    expect(credentials).toHaveLength(1);
    expect(credentials[0]).toMatchObject({
      provider: 'firecrawl',
      account: 'default',
      capability: 'search',
      field: 'api_key',
      key_version: 'v1',
    });
    expect(JSON.stringify(exported)).not.toContain('ciphertext');
    expect(JSON.stringify(exported)).not.toContain('wrapped_dek');
    expect(JSON.stringify(exported)).not.toContain('736563726574');

    // The TTL is real: after expiresAt the stored document is refused.
    expect(
      await account.readExport({
        workspaceId: WORKSPACE_A,
        id: summary.id,
        now: Date.parse(summary.expiresAt) + 1,
      }),
    ).toBeUndefined();
    expect(await account.listExports({ workspaceId: WORKSPACE_A, now: NOW })).toHaveLength(1);
  });

  test('a deletion is scheduled, cancellable, then purged after the retention window', async () => {
    const actor = { kind: 'operator_user' as const, id: USER_B };
    const requested = await account.requestDeletion({
      workspaceId: WORKSPACE_B,
      requestedBy: USER_B,
      actor,
      now: NOW,
    });
    expect(requested.active).toBe(true);
    expect(Date.parse(requested.purgeAfter)).toBe(NOW + 30 * 86_400_000);
    expect((await account.deletion(WORKSPACE_B))?.active).toBe(true);

    const cancelled = await account.cancelDeletion({ workspaceId: WORKSPACE_B, actor });
    expect(cancelled?.active).toBe(false);
    expect(cancelled?.cancelledAt).not.toBeNull();
    // A cancelled request is never purged, even long after its original date.
    expect(await account.purgeDue({ now: NOW + 60 * 86_400_000 })).toEqual([]);

    await account.requestDeletion({
      workspaceId: WORKSPACE_B,
      requestedBy: USER_B,
      actor,
      now: NOW,
    });
    expect(await account.purgeDue({ now: NOW + 29 * 86_400_000 })).toEqual([]);
    const purged = await account.purgeDue({ now: NOW + 31 * 86_400_000 });
    expect(purged).toContain(WORKSPACE_B);

    const [rows] = await db.sql.unsafe(
      `SELECT
         (SELECT count(*)::int FROM workspaces WHERE id = $1) AS workspaces,
         (SELECT count(*)::int FROM workspace_memberships WHERE workspace_id = $1) AS memberships,
         (SELECT count(*)::int FROM workspace_domains WHERE workspace_id = $1) AS domains`,
      [WORKSPACE_B],
    );
    expect(rows).toEqual({ workspaces: 0, memberships: 0, domains: 0 });
  });
});
