import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
  BetaAdmission,
  BetaInviteExistsError,
  BetaInviteInvalidError,
} from '../../src/platform/beta/beta-admission';
import { SqlDatabase } from '../../src/platform/database';
import type { PlatformConfig } from '../../src/platform/platform-config';
import { WorkspaceStore } from '../../src/platform/workspaces/workspace-store';
import { createTestDatabase, type TestDatabase } from '../support/postgres-platform';

const url = process.env.DATABASE_URL;
const BASE_DOMAIN = 'ostia.test';

const config: PlatformConfig = {
  baseDomain: BASE_DOMAIN,
  publicScheme: 'http',
  trustProxy: false,
  secureCookies: true,
  sessionTtlSeconds: 3600,
  identitySessionTtlSeconds: 300,
  handoffTtlSeconds: 60,
  authFixture: true,
};

describe.skipIf(!url)('Beta admission against PostgreSQL', () => {
  let db: TestDatabase;
  let database: SqlDatabase;
  let workspaces: WorkspaceStore;
  let beta: BetaAdmission;

  beforeAll(async () => {
    db = await createTestDatabase(url!);
    await db.applyMigrations();
    database = new SqlDatabase(db.url);
    workspaces = new WorkspaceStore(database, BASE_DOMAIN);
    beta = new BetaAdmission(database, workspaces, config);
  }, 120_000);

  afterAll(async () => {
    await database?.close();
    await db?.drop();
  }, 60_000);

  function identity(email: string) {
    return { issuer: 'https://idp.ostia.test', subject: email, email };
  }

  test('an invite is email-bound, single use and creates the Personal Workspace', async () => {
    const created = await beta.createInvite({
      email: 'invitee@example.test',
      invitedBy: 'operator',
      note: 'first beta cohort',
    });
    expect(created.token.startsWith('ostia_beta_')).toBe(true);
    const described = await beta.describeInvite(created.token);
    expect(described.email).toBe('invitee@example.test');
    expect(described.role).toBe('owner');

    // The token is a bearer secret: only its hash is stored.
    const stored = await db.sql.unsafe<{ token_hash: string }[]>(
      'SELECT token_hash FROM beta_invites WHERE id = $1',
      [created.invite.id],
    );
    expect(stored[0]!.token_hash).not.toBe(created.token);

    const admitted = await beta.admitIdentity({ identity: identity('invitee@example.test') });
    expect(admitted).toBeDefined();
    expect(admitted!.workspaceId).toBeTruthy();
    const host = await workspaces.hostFor(admitted!.workspaceId);
    expect(host).toBe('personal-workspace.ostia.test');
    expect(await workspaces.membership(admitted!.userId, admitted!.workspaceId)).toEqual({
      role: 'owner',
    });

    // One invite, one identity: the second sign-in has no open invite.
    expect(
      await beta.admitIdentity({ identity: identity('invitee@example.test') }),
    ).toBeUndefined();
    const invites = await beta.listInvites();
    expect(invites.find((entry) => entry.id === created.invite.id)?.acceptedAt).not.toBeNull();
  });

  test('an invite cannot admit another email and a revoked invite is invalid', async () => {
    const created = await beta.createInvite({ email: 'right@example.test', invitedBy: 'operator' });
    await expect(
      beta.admitIdentity({ identity: identity('wrong@example.test'), inviteId: created.invite.id }),
    ).rejects.toBeInstanceOf(BetaInviteInvalidError);
    await beta.revokeInvite(created.invite.id, 'operator');
    await expect(beta.describeInvite(created.token)).rejects.toBeInstanceOf(BetaInviteInvalidError);
    expect(await beta.admitIdentity({ identity: identity('right@example.test') })).toBeUndefined();
  });

  test('an expired invite is refused', async () => {
    const created = await beta.createInvite({ email: 'late@example.test', invitedBy: 'operator' });
    await db.sql.unsafe(
      "UPDATE beta_invites SET created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' WHERE id = $1",
      [created.invite.id],
    );
    await expect(beta.describeInvite(created.token)).rejects.toBeInstanceOf(BetaInviteInvalidError);
    expect(await beta.admitIdentity({ identity: identity('late@example.test') })).toBeUndefined();
  });

  test('admin provisioning onboards a known identity idempotently', async () => {
    const first = await beta.provision({
      identity: identity('provisioned@example.test'),
      workspaceName: 'Provisioned Workspace',
    });
    expect(first.created).toBe(true);
    expect(first.host).toBe('provisioned-workspace.ostia.test');
    const second = await beta.provision({
      identity: identity('provisioned@example.test'),
      workspaceName: 'Ignored Name',
    });
    expect(second.created).toBe(false);
    expect(second.workspaceId).toBe(first.workspaceId);
  });

  test('one live invite per address, and an expired one is replaceable', async () => {
    await beta.createInvite({ email: 'duplicate@example.test', invitedBy: 'operator' });
    await expect(
      beta.createInvite({ email: 'duplicate@example.test', invitedBy: 'operator' }),
    ).rejects.toBeInstanceOf(BetaInviteExistsError);

    // The unique index cannot test expiry, so the expired row is retired by
    // the next create instead of blocking the address forever.
    await db.sql.unsafe(
      "UPDATE beta_invites SET created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' WHERE lower(email) = 'duplicate@example.test'",
    );
    const replacement = await beta.createInvite({
      email: 'duplicate@example.test',
      invitedBy: 'operator',
    });
    expect(replacement.token.startsWith('ostia_beta_')).toBe(true);
  });
});
