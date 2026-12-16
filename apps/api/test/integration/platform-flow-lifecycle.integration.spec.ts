import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { AuditLog } from '../../src/platform/audit/audit-log';
import { SqlDatabase } from '../../src/platform/database';
import {
  CatalogVersionConflictError,
  FlowCatalog,
  FlowReservedIdError,
  FlowStateError,
  FlowUnavailableError,
} from '../../src/platform/flows/flow-catalog';
import {
  FlowKeys,
  KeyIdempotencyConflictError,
  KeyNotActiveError,
} from '../../src/platform/flows/flow-keys';
import type { AuditActor } from '../../src/platform/identity/principal';
import { createTestDatabase, type TestDatabase } from '../support/postgres-platform';

const url = process.env.DATABASE_URL;
const WORKSPACE = '11111111-1111-4111-8111-111111111111';
const ACTOR: AuditActor = { kind: 'operator_user', id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };
const R2 = 'cloudflare.r2.single-native';
const FIRECRAWL = 'firecrawl.search.balanced-control';
const KEYS_FLOW = 'test.keys.lifecycle';

describe.skipIf(!url)('Flow lifecycle against PostgreSQL', () => {
  let db: TestDatabase;
  let database: SqlDatabase;
  let catalog: FlowCatalog;
  let keys: FlowKeys;

  beforeAll(async () => {
    db = await createTestDatabase(url!);
    await db.applyMigrations();
    await db.seed('0001_two_workspaces.sql');
    database = new SqlDatabase(db.url);
    const audit = new AuditLog(database);
    catalog = new FlowCatalog(database);
    keys = new FlowKeys(database, audit, catalog);
    await catalog.publish({
      version: 1,
      source: 'catalog: v1\nflows: r2, firecrawl, keys',
      flows: [R2, FIRECRAWL, KEYS_FLOW],
      actor: ACTOR,
    });
  }, 120_000);

  afterAll(async () => {
    await database?.close();
    await db?.drop();
  }, 60_000);

  test('the catalog is versioned and a revision is immutable', async () => {
    const active = await catalog.activeVersion();
    expect(active).toMatchObject({ version: 1, status: 'active', publishedBy: ACTOR });

    const again = await catalog.publish({
      version: 1,
      source: 'catalog: v1\nflows: r2, firecrawl, keys',
      flows: [R2, FIRECRAWL, KEYS_FLOW],
      actor: ACTOR,
    });
    expect(again.created).toBe(false);

    await expect(
      catalog.publish({ version: 1, source: 'catalog: v1 changed', flows: [R2], actor: ACTOR }),
    ).rejects.toThrow(CatalogVersionConflictError);
    // The Flow list is part of the revision content, not just the source text.
    await expect(
      catalog.publish({
        version: 1,
        source: 'catalog: v1\nflows: r2, firecrawl, keys',
        flows: [R2],
        actor: ACTOR,
      }),
    ).rejects.toThrow(CatalogVersionConflictError);

    await catalog.publish({
      version: 2,
      source: 'catalog: v2\nflows: r2, firecrawl, keys',
      flows: [R2, FIRECRAWL, KEYS_FLOW],
      actor: ACTOR,
    });
    expect((await catalog.versions()).map(({ version, status }) => [version, status])).toEqual([
      [2, 'active'],
      [1, 'superseded'],
    ]);
    // A new catalog revision does not change a Flow's lifecycle state.
    expect((await catalog.definition(R2))?.state).toBe('disabled');
  });

  test('state transitions are validated and audited once', async () => {
    const enabled = await catalog.transition({
      flowId: R2,
      to: 'enabled',
      actor: ACTOR,
      reason: 'beta operator enabled R2',
    });
    expect(enabled.changed).toBe(true);
    expect(enabled.definition.state).toBe('enabled');

    const repeated = await catalog.transition({ flowId: R2, to: 'enabled', actor: ACTOR });
    expect(repeated.changed).toBe(false);
    let transitions = await catalog.transitions(R2);
    expect(transitions).toHaveLength(1);
    expect(transitions[0]).toMatchObject({
      from: 'disabled',
      to: 'enabled',
      stateVersion: 1,
      actor: ACTOR,
      reason: 'beta operator enabled R2',
    });

    await catalog.transition({ flowId: R2, to: 'disabled', actor: ACTOR });
    await catalog.transition({ flowId: R2, to: 'retired', actor: ACTOR, reason: 'replaced' });
    transitions = await catalog.transitions(R2);
    expect(transitions.map(({ to }) => to)).toEqual(['enabled', 'disabled', 'retired']);
    await expect(catalog.transition({ flowId: R2, to: 'enabled', actor: ACTOR })).rejects.toThrow(
      FlowStateError,
    );
  });

  test('a retired or explicitly reserved ID cannot be published again', async () => {
    await expect(
      catalog.publish({ version: 3, source: 'catalog: v3', flows: [R2], actor: ACTOR }),
    ).rejects.toThrow(FlowReservedIdError);
    const reserved = await catalog.reserve({
      flowId: 'legacy.flow',
      reason: 'ID stays reserved',
      actor: ACTOR,
    });
    expect(reserved.reserved).toBe(true);
    expect(await catalog.reserve({ flowId: 'legacy.flow', reason: 'again', actor: ACTOR })).toEqual(
      { reserved: false },
    );
    await expect(
      catalog.publish({
        version: 3,
        source: 'catalog: v3',
        flows: ['legacy.flow'],
        actor: ACTOR,
      }),
    ).rejects.toThrow(FlowReservedIdError);
    // The failed publish left no version behind.
    expect((await catalog.activeVersion())?.version).toBe(2);
  });

  test('a disabled Flow issues no key, and retirement revokes live grants', async () => {
    await expect(
      keys.grant({
        workspaceId: WORKSPACE,
        flowId: FIRECRAWL,
        idempotencyKey: 'grant-disabled-1',
        actor: ACTOR,
      }),
    ).rejects.toThrow(FlowUnavailableError);

    await catalog.transition({ flowId: KEYS_FLOW, to: 'enabled', actor: ACTOR });
    const live = await keys.grant({
      workspaceId: WORKSPACE,
      flowId: KEYS_FLOW,
      idempotencyKey: 'grant-retire-live',
      actor: ACTOR,
    });
    await catalog.transition({ flowId: KEYS_FLOW, to: 'retired', actor: ACTOR, reason: 'done' });
    await expect(
      keys.grant({
        workspaceId: WORKSPACE,
        flowId: KEYS_FLOW,
        idempotencyKey: 'grant-retired-1',
        actor: ACTOR,
      }),
    ).rejects.toThrow(FlowUnavailableError);
    // A retired Flow keeps its keys for investigation until the revocation
    // retry confirms them.
    expect((await keys.get(WORKSPACE, live.key.id))?.status).toBe('active');
    const revoked = await keys.revokeAllForFlow({
      workspaceId: WORKSPACE,
      flowId: KEYS_FLOW,
      actor: ACTOR,
    });
    expect(revoked.revoked.map(({ id }) => id)).toContain(live.key.id);
  });

  test('grant, rotate, revoke and expiry are idempotent', async () => {
    const flow = 'test.keys.idempotency';
    await catalog.publish({
      version: 4,
      source: 'catalog: v4',
      flows: [flow],
      actor: ACTOR,
    });
    await catalog.transition({ flowId: flow, to: 'enabled', actor: ACTOR });

    const first = await keys.grant({
      workspaceId: WORKSPACE,
      flowId: flow,
      idempotencyKey: 'grant-key-0001',
      actor: ACTOR,
    });
    expect(first).toMatchObject({ replayed: false, key: { version: 1, status: 'active' } });
    const firstAgain = await keys.grant({
      workspaceId: WORKSPACE,
      flowId: flow,
      idempotencyKey: 'grant-key-0001',
      actor: ACTOR,
    });
    expect(firstAgain.replayed).toBe(true);
    expect(firstAgain.key.id).toBe(first.key.id);
    await expect(
      keys.grant({
        workspaceId: WORKSPACE,
        flowId: flow,
        idempotencyKey: 'grant-key-0001',
        expiresAt: '2030-01-01T00:00:00.000Z',
        actor: ACTOR,
      }),
    ).rejects.toThrow(KeyIdempotencyConflictError);

    const second = await keys.grant({
      workspaceId: WORKSPACE,
      flowId: flow,
      idempotencyKey: 'grant-key-0002',
      actor: ACTOR,
    });
    expect(second.key.version).toBe(2);

    const rotated = await keys.rotate({
      workspaceId: WORKSPACE,
      keyId: first.key.id,
      idempotencyKey: 'rotate-key-0001',
      actor: ACTOR,
    });
    expect(rotated.key.version).toBe(3);
    expect(rotated.previous).toMatchObject({ status: 'rotated', rotatedTo: rotated.key.id });
    const rotatedAgain = await keys.rotate({
      workspaceId: WORKSPACE,
      keyId: first.key.id,
      idempotencyKey: 'rotate-key-0001',
      actor: ACTOR,
    });
    expect(rotatedAgain.replayed).toBe(true);
    expect(rotatedAgain.key.id).toBe(rotated.key.id);
    await expect(
      keys.rotate({
        workspaceId: WORKSPACE,
        keyId: first.key.id,
        idempotencyKey: 'rotate-key-0002',
        actor: ACTOR,
      }),
    ).rejects.toThrow(KeyNotActiveError);

    const revoked = await keys.revoke({
      workspaceId: WORKSPACE,
      keyId: rotated.key.id,
      idempotencyKey: 'revoke-key-0001',
      actor: ACTOR,
    });
    expect(revoked).toMatchObject({ replayed: false, key: { status: 'revoked' } });
    expect(
      await keys.revoke({
        workspaceId: WORKSPACE,
        keyId: rotated.key.id,
        idempotencyKey: 'revoke-key-0001',
        actor: ACTOR,
      }),
    ).toMatchObject({ replayed: true, key: { status: 'revoked' } });
    expect(
      await keys.revoke({
        workspaceId: WORKSPACE,
        keyId: rotated.key.id,
        idempotencyKey: 'revoke-key-0002',
        actor: ACTOR,
      }),
    ).toMatchObject({ replayed: true, key: { status: 'revoked' } });

    const expiring = await keys.grant({
      workspaceId: WORKSPACE,
      flowId: flow,
      idempotencyKey: 'grant-key-0003',
      expiresAt: '2030-01-01T00:00:00.000Z',
      actor: ACTOR,
    });
    const expired = await keys.expire({
      workspaceId: WORKSPACE,
      at: new Date('2031-01-01T00:00:00.000Z'),
      actor: ACTOR,
    });
    expect(expired.expired.map(({ id }) => id)).toContain(expiring.key.id);
    expect(
      await keys.expire({
        workspaceId: WORKSPACE,
        at: new Date('2031-01-01T00:00:00.000Z'),
        actor: ACTOR,
      }),
    ).toEqual({ expired: [] });

    const counts = await db.withWorkspace(WORKSPACE, (tenant) =>
      tenant.unsafe<{ action: string; count: string }>(
        `SELECT action, count(*)::int AS count FROM audit_events
          WHERE workspace_id = $1 AND action LIKE 'flow.key.%'
          GROUP BY action ORDER BY action`,
        [WORKSPACE],
      ),
    );
    expect(Object.fromEntries(counts.map(({ action, count }) => [action, Number(count)]))).toEqual({
      'flow.key.expire': 1,
      'flow.key.grant': 4,
      'flow.key.revoke': 2,
      'flow.key.rotate': 1,
    });
  });

  test('concurrent grants with one idempotency key issue one key', async () => {
    const flow = 'test.keys.concurrent';
    await catalog.publish({ version: 5, source: 'catalog: v5', flows: [flow], actor: ACTOR });
    await catalog.transition({ flowId: flow, to: 'enabled', actor: ACTOR });
    const [left, right] = await Promise.all([
      keys.grant({
        workspaceId: WORKSPACE,
        flowId: flow,
        idempotencyKey: 'concurrent-grant-1',
        actor: ACTOR,
      }),
      keys.grant({
        workspaceId: WORKSPACE,
        flowId: flow,
        idempotencyKey: 'concurrent-grant-1',
        actor: ACTOR,
      }),
    ]);
    expect(left.key.id).toBe(right.key.id);
    expect((await keys.list(WORKSPACE, flow)).length).toBe(1);
  });
});
