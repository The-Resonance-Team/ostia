import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import type { CloudflareProductId, R2AccessKeyRequest, R2BucketRunRequest } from '@ostia/contracts';
import { AuditLog } from '../../src/platform/audit/audit-log';
import { SqlDatabase } from '../../src/platform/database';
import { serveFake, type FakeServer } from '../support/fake-server';
import { MemoryAuditor, MemoryR2KeyStore as MemoryKeyStore } from '../support/memory-r2';
import { createTestDatabase, type TestDatabase } from '../support/postgres-platform';
import {
  PRODUCTS_ACCOUNT,
  PRODUCTS_TOKEN,
  PRODUCTS_TOKEN_ID,
  READ_GROUP_ID,
  WRITE_GROUP_ID,
  cloudflareProductsFixture,
  type CloudflareProductsFixtureOptions,
} from '../support/fakes/cloudflare-products';
import { CloudflareConnectionStore } from '../../src/modules/cloudflare/connection/connection-store';
import type { CloudflareStoredConnection } from '../../src/modules/cloudflare/connection/token';
import type { AuditActor } from '../../src/platform/identity/principal';
import { CloudflareProductAccess } from '../../src/modules/cloudflare/products/product-access';
import { CloudflareProductActions } from '../../src/modules/cloudflare/products/product-actions';
import { CloudflareProductDetails } from '../../src/modules/cloudflare/products/product-detail';
import { CloudflareProductsHttp } from '../../src/modules/cloudflare/products/product-http';
import { CloudflareInventoryService } from '../../src/modules/cloudflare/products/product-inventory';
import { R2Access } from '../../src/modules/cloudflare/products/r2-access';
import {
  R2ProductCatalog,
  R2PathDisabledError,
} from '../../src/modules/cloudflare/products/r2-catalog';
import {
  PostgresR2KeyStore,
  type R2KeyRecord,
} from '../../src/modules/cloudflare/products/r2-key-store';
import {
  PostgresR2RunStore,
  type R2RunPatch,
  type R2RunRecord,
  type R2RunStore,
} from '../../src/modules/cloudflare/products/r2-run-store';
import { R2BucketRuns } from '../../src/modules/cloudflare/products/r2-runs';

const WORKSPACE = '11111111-1111-4111-8111-111111111111';
const ACTOR: AuditActor = { kind: 'operator_user', id: 'fixture-operator' };
const CONNECTION: CloudflareStoredConnection = {
  tokens: [
    {
      id: PRODUCTS_TOKEN_ID,
      token: PRODUCTS_TOKEN,
      accounts: [PRODUCTS_ACCOUNT],
      primaryAccountId: PRODUCTS_ACCOUNT,
      permissions: { [PRODUCTS_ACCOUNT]: 4 },
    },
  ],
  accounts: [{ id: PRODUCTS_ACCOUNT, account: 'default', name: 'Fixture Cloud' }],
};

const servers: FakeServer[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.stop();
});

class MemoryRunStore implements R2RunStore {
  rows = new Map<string, R2RunRecord>();
  /** Fails the update that would register an issued key, a crash between checkpoints. */
  failKeyRegistration = false;
  async create(record: R2RunRecord) {
    const existing = [...this.rows.values()].find(
      (row) => row.workspaceId === record.workspaceId && row.fingerprint === record.fingerprint,
    );
    if (existing) return { record: existing, created: false };
    this.rows.set(record.id, record);
    return { record, created: true };
  }
  async get(workspaceId: string, id: string) {
    const row = this.rows.get(id);
    return row?.workspaceId === workspaceId ? row : undefined;
  }
  async update(workspaceId: string, id: string, expectedVersion: number, patch: R2RunPatch) {
    const row = this.rows.get(id);
    if (this.failKeyRegistration && patch.keyId !== undefined) {
      this.failKeyRegistration = false;
      return undefined;
    }
    if (!row || row.workspaceId !== workspaceId || row.version !== expectedVersion)
      return undefined;
    const next = {
      ...row,
      ...patch,
      version: row.version + 1,
      updatedAt: new Date().toISOString(),
    };
    this.rows.set(id, next);
    return next;
  }
}

class EnabledCatalog extends R2ProductCatalog {
  override paths() {
    return {
      'existing-bucket': { status: 'enabled' as const },
      'new-bucket': { status: 'enabled' as const },
    };
  }
}

function start(options: CloudflareProductsFixtureOptions = {}, requestTimeoutMs?: number) {
  const fixture = cloudflareProductsFixture(options);
  const server = serveFake(fixture.handler);
  servers.push(server);
  const http = new CloudflareProductsHttp({
    // The token POST carries no caller signal, so a test timeout aborts the
    // fetch itself: the caller sees an ambiguous failure, never a rejection.
    fetch:
      requestTimeoutMs === undefined
        ? server.fetch
        : async (input, init) => {
            const controller = new AbortController();
            const timer = setTimeout(
              () => controller.abort(new DOMException('timed out', 'TimeoutError')),
              requestTimeoutMs,
            );
            try {
              return await server.fetch(input, { ...init, signal: controller.signal });
            } finally {
              clearTimeout(timer);
            }
          },
    baseUrl: `${server.origin}/client/v4`,
  });
  const access = new CloudflareProductAccess({
    read: async () => CONNECTION,
  } as unknown as CloudflareConnectionStore);
  const keys = new MemoryKeyStore();
  const runs = new MemoryRunStore();
  const audit = new MemoryAuditor();
  const r2 = new R2Access(access, http, keys, audit);
  return {
    fixture,
    server,
    keys,
    runs,
    audit,
    inventory: new CloudflareInventoryService(access, http),
    details: new CloudflareProductDetails(access, http),
    actions: new CloudflareProductActions(access, http),
    r2,
    bucketRuns: (catalog: R2ProductCatalog) => new R2BucketRuns(access, http, r2, runs, catalog),
    catalog: new R2ProductCatalog(),
    enabledCatalog: new EnabledCatalog(),
  };
}

const keyRequest = (overrides: Partial<R2AccessKeyRequest> = {}): R2AccessKeyRequest => ({
  bucket: 'reports',
  jurisdiction: 'default',
  permission: 'read',
  label: 'fixture key',
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  ...overrides,
});

const runRequest = (overrides: Partial<R2BucketRunRequest> = {}): R2BucketRunRequest => ({
  bucket: 'run-bucket',
  jurisdiction: 'default',
  permission: 'read',
  label: 'fixture run',
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  ...overrides,
});

describe('Cloudflare product inventory over an HTTP fixture', () => {
  test('R2 follows result_info.cursor until the last page', async () => {
    const { inventory } = start();
    const first = await inventory.one(WORKSPACE, ACTOR, 'r2');
    expect(first.state).toBe('ok');
    expect(first.resources.map(({ name }) => name)).toEqual(['reports', 'media']);
    expect(first.next).toBeString();
    const second = await inventory.one(WORKSPACE, ACTOR, 'r2', first.next);
    expect(second.resources.map(({ name }) => name)).toEqual(['backups']);
    expect(second.next).toBeUndefined();
  });

  test('D1 follows result_info.total_pages', async () => {
    const { inventory } = start();
    const first = await inventory.one(WORKSPACE, ACTOR, 'd1');
    expect(first.resources.map(({ name }) => name)).toEqual(['db-1', 'db-2']);
    const second = await inventory.one(WORKSPACE, ACTOR, 'd1', first.next);
    expect(second.resources.map(({ name }) => name)).toEqual(['db-3']);
    expect(second.next).toBeUndefined();
  });

  test('KV follows result_info.total_count', async () => {
    const { inventory } = start();
    const first = await inventory.one(WORKSPACE, ACTOR, 'kv');
    expect(first.resources.map(({ name }) => name)).toEqual(['namespace-1', 'namespace-2']);
    const second = await inventory.one(WORKSPACE, ACTOR, 'kv', first.next);
    expect(second.resources.map(({ name }) => name)).toEqual(['namespace-3']);
    expect(second.next).toBeUndefined();
  });

  test('Queues, Workers AI and DNS page; Workers and Vectorize are one collection', async () => {
    const { inventory } = start();
    const queues = await inventory.one(WORKSPACE, ACTOR, 'queues');
    expect(queues.next).toBeString();
    expect((await inventory.one(WORKSPACE, ACTOR, 'queues', queues.next)).next).toBeUndefined();
    const ai = await inventory.one(WORKSPACE, ACTOR, 'workers-ai');
    expect(ai.next).toBeString();
    const dns = await inventory.one(WORKSPACE, ACTOR, 'dns');
    expect(dns.next).toBeString();
    const workers = await inventory.one(WORKSPACE, ACTOR, 'workers');
    expect(workers.resources.map(({ name }) => name)).toEqual(['api-worker', 'cron-worker']);
    expect(workers.next).toBeUndefined();
    const vectorize = await inventory.one(WORKSPACE, ACTOR, 'vectorize');
    expect(vectorize.resources.map(({ name }) => name)).toEqual(['index-1', 'index-2']);
    expect(vectorize.next).toBeUndefined();
  });

  test('one failing product leaves the other products intact', async () => {
    const { inventory, fixture } = start();
    fixture.state.fail('GET /accounts/' + PRODUCTS_ACCOUNT + '/d1/database');
    const answer = await inventory.all(WORKSPACE, ACTOR);
    expect(answer.partial).toBe(true);
    expect(answer.account).toBe('default');
    const d1 = answer.products.find(({ product }) => product === 'd1')!;
    expect(d1.state).toBe('failed');
    expect(d1.error).toContain('500');
    expect(d1.resources).toEqual([]);
    for (const { product, state } of answer.products.filter(({ product }) => product !== 'd1'))
      expect({ product, state }).toEqual({ product, state: 'ok' });
  });

  test('an invalid cursor is rejected instead of resuming somewhere else', async () => {
    const { inventory } = start();
    expect((await inventory.one(WORKSPACE, ACTOR, 'r2', 'not-a-cursor')).state).toBe('failed');
    expect((await inventory.one(WORKSPACE, ACTOR, 'r2', 'not-a-cursor')).error).toContain(
      'Invalid inventory cursor',
    );
  });

  test('a token rejection stays an explicit rejection; a rate limit is ambiguous', async () => {
    const { inventory, fixture } = start();
    fixture.state.scenario = 'forbidden';
    const denied = await inventory.one(WORKSPACE, ACTOR, 'r2');
    expect(denied.state).toBe('failed');
    expect(denied.error).toContain('403');
    fixture.state.scenario = 'rate-limit';
    const unclear = await inventory.one(WORKSPACE, ACTOR, 'r2');
    expect(unclear.state).toBe('failed');
    expect(unclear.error).toContain('rate limited');
    fixture.state.scenario = 'success';
  });

  test('detail keeps available sections when one sub-resource is denied', async () => {
    const { details, fixture } = start();
    fixture.state.fail('GET /accounts/' + PRODUCTS_ACCOUNT + '/r2/buckets/reports/cors');
    const detail = await details.get(WORKSPACE, ACTOR, 'r2', 'reports');
    expect(detail.product).toBe('r2');
    expect(detail.consoleUrl).toContain('dash.cloudflare.com');
    const cors = detail.sections.find(({ label }) => label === 'CORS')!;
    const properties = detail.sections.find(({ label }) => label === 'Bucket properties')!;
    expect(cors.status).toBe('unavailable');
    expect(properties.status).toBe('available');
  });

  test('D1 and KV actions create and delete through their own endpoints', async () => {
    const { actions, fixture } = start();
    const created = await actions.run(WORKSPACE, ACTOR, 'd1', {
      action: 'create',
      input: { name: 'new-database' },
    });
    expect(created.detail).toMatchObject({ name: 'new-database' });
    const id = (created.detail as { uuid: string }).uuid;
    expect(fixture.state.d1.some((row) => row.uuid === id)).toBe(true);
    await actions.run(WORKSPACE, ACTOR, 'd1', { action: 'delete', resourceId: id });
    expect(fixture.state.d1.some((row) => row.uuid === id)).toBe(false);

    const namespace = await actions.run(WORKSPACE, ACTOR, 'kv', {
      action: 'create',
      input: { title: 'new-namespace' },
    });
    expect(namespace.detail).toMatchObject({ title: 'new-namespace' });
    const kvId = (namespace.detail as { id: string }).id;
    await actions.run(WORKSPACE, ACTOR, 'kv', { action: 'delete', resourceId: kvId });
    expect(fixture.state.kv.some((row) => row.id === kvId)).toBe(false);
  });

  test('an unknown product action is rejected before any request', async () => {
    const { actions } = start();
    await expect(
      actions.run(WORKSPACE, ACTOR, 'd1', { action: 'drop-everything' }),
    ).rejects.toThrow('d1 does not support action drop-everything');
  });
});

describe('Cloudflare product detail and actions', () => {
  const RESOURCES: Readonly<Record<CloudflareProductId, string>> = {
    r2: 'reports',
    d1: 'd1-1',
    kv: 'kv-1',
    queues: 'queue-1',
    workers: 'api-worker',
    'workers-ai': '@cf/model-1',
    vectorize: 'index-1',
    dns: 'zone-1',
  };

  test('every product serves a detail with at least one readable section', async () => {
    const { details } = start();
    for (const [product, id] of Object.entries(RESOURCES) as [CloudflareProductId, string][]) {
      const detail = await details.get(WORKSPACE, ACTOR, product, id);
      expect({ product, id: detail.id }).toEqual({ product, id });
      expect({
        product,
        available: detail.sections.some(({ status }) => status === 'available'),
      }).toEqual({ product, available: true });
    }
  });

  test('the remaining product actions reach their own endpoints', async () => {
    const { actions, fixture } = start();
    const queue = await actions.run(WORKSPACE, ACTOR, 'queues', {
      action: 'create',
      input: { queue_name: 'new-queue' },
    });
    const queueId = (queue.detail as { queue_id: string }).queue_id;
    await actions.run(WORKSPACE, ACTOR, 'queues', { action: 'delete', resourceId: queueId });
    expect(fixture.state.queues.some(({ queue_id }) => queue_id === queueId)).toBe(false);

    await actions.run(WORKSPACE, ACTOR, 'workers', {
      action: 'delete',
      resourceId: 'cron-worker',
    });
    expect(fixture.state.workers).not.toContain('cron-worker');

    const ai = await actions.run(WORKSPACE, ACTOR, 'workers-ai', {
      action: 'run',
      input: { model: '@cf/model-1', prompt: 'hello' },
    });
    expect(ai.detail).toMatchObject({ response: 'answer from @cf/model-1' });

    await actions.run(WORKSPACE, ACTOR, 'vectorize', {
      action: 'create',
      input: { name: 'new-index' },
    });
    await actions.run(WORKSPACE, ACTOR, 'vectorize', {
      action: 'delete',
      resourceId: 'new-index',
    });
    expect(fixture.state.indexes.some(({ name }) => name === 'new-index')).toBe(false);

    const record = await actions.run(WORKSPACE, ACTOR, 'dns', {
      action: 'create-record',
      resourceId: 'zone-1',
      input: { type: 'A', name: 'www', content: '192.0.2.1' },
    });
    await actions.run(WORKSPACE, ACTOR, 'dns', {
      action: 'delete-record',
      resourceId: 'zone-1',
      input: { recordId: (record.detail as { id: string }).id },
    });
    expect(fixture.state.dnsRecords['zone-1']).toHaveLength(0);
  });
});

describe('R2 policy lookup and key lifecycle', () => {
  test('policy lookup reports the bucket, jurisdiction, endpoint and permission groups', async () => {
    const { r2 } = start();
    const policy = await r2.policy(WORKSPACE, ACTOR, { bucket: 'reports', jurisdiction: 'eu' });
    expect(policy).toMatchObject({
      account: 'default',
      accountId: PRODUCTS_ACCOUNT,
      bucket: 'reports',
      jurisdiction: 'eu',
      endpoint: 'https://' + PRODUCTS_ACCOUNT + '.eu.r2.cloudflarestorage.com',
      bucketReadable: true,
      policyResource: 'com.cloudflare.edge.r2.bucket.' + PRODUCTS_ACCOUNT + '_eu_reports',
    });
    expect(policy.permissionGroups).toContainEqual({
      permission: 'read',
      name: 'Workers R2 Storage Bucket Item Read',
      groupId: READ_GROUP_ID,
      state: 'available',
    });
    expect(policy.permissionGroups).toContainEqual({
      permission: 'read-write',
      name: 'Workers R2 Storage Bucket Item Write',
      groupId: WRITE_GROUP_ID,
      state: 'available',
    });
  });

  test('issuing a key records the token id, never the secret, and revoking deletes it upstream', async () => {
    const { r2, keys, server } = start();
    const issued = await r2.issue(WORKSPACE, ACTOR, keyRequest());
    expect(issued.credentials.type).toBe('r2');
    expect(issued.credentials.endpoint).toBe(
      'https://' + PRODUCTS_ACCOUNT + '.r2.cloudflarestorage.com',
    );
    expect(issued.credentials.secretAccessKey).toMatch(/^[a-f0-9]{64}$/u);
    expect(issued.credentials.secretAccessKey).not.toContain('secret-of');
    expect(keys.rows).toHaveLength(1);
    expect(JSON.stringify(keys.rows[0])).not.toContain('secret-of');
    expect(keys.rows[0]!.accessKeyId).toBe(issued.key.accessKeyId);
    expect((await r2.list(WORKSPACE))[0]).toMatchObject({
      id: issued.key.id,
      revokedAt: null,
      bucket: 'reports',
    });

    const revoked = await r2.revoke(WORKSPACE, ACTOR, issued.key.id);
    expect(revoked.revokedAt).toBeString();
    expect(
      server.requests.some(
        ({ method, path }) =>
          method === 'DELETE' && path.endsWith('/tokens/' + issued.key.accessKeyId),
      ),
    ).toBe(true);
  });

  test('a key record failure revokes the token it just created', async () => {
    const { r2, keys, fixture } = start();
    keys.failInsert = true;
    await expect(r2.issue(WORKSPACE, ACTOR, keyRequest())).rejects.toThrow('key store unavailable');
    expect(fixture.state.tokens).toHaveLength(0);
    expect(keys.rows).toHaveLength(0);
  });

  test('a failed provider revoke stays on the key and a retry confirms it', async () => {
    const { r2, keys, fixture } = start();
    const issued = await r2.issue(WORKSPACE, ACTOR, keyRequest());
    fixture.state.fail(
      'DELETE /accounts/' + PRODUCTS_ACCOUNT + '/tokens/' + issued.key.accessKeyId,
    );
    await expect(r2.revoke(WORKSPACE, ACTOR, issued.key.id)).rejects.toThrow(
      'Cloudflare did not confirm the revoke',
    );
    expect(keys.rows[0]).toMatchObject({ revokedAt: null, revocation: 'pending-provider' });
    const retried = await r2.revoke(WORKSPACE, ACTOR, issued.key.id);
    expect(retried.revokedAt).toBeString();
    expect(keys.rows[0]!.revocation).toBeUndefined();
  });
});

describe('R2 grant lifecycle', () => {
  test('the grant record carries issuer, scope, actor and key version but never the secret', async () => {
    const { r2, keys, audit } = start();
    const issued = await r2.issue(WORKSPACE, ACTOR, keyRequest());
    const record = keys.rows[0]!;
    expect(record).toMatchObject({
      issuer: 'cloudflare',
      keyVersion: 1,
      actorKind: 'operator_user',
      actorId: 'fixture-operator',
      accountId: PRODUCTS_ACCOUNT,
      bucket: 'reports',
      jurisdiction: 'default',
      permission: 'read',
    });
    expect(record.handoffAt).toBeString();
    expect(JSON.stringify(keys.rows)).not.toContain(issued.credentials.secretAccessKey);
    expect(JSON.stringify(keys.rows)).not.toContain('secret-of');

    const [listed] = await r2.list(WORKSPACE);
    expect(listed).toMatchObject({
      id: issued.key.id,
      issuer: 'cloudflare',
      keyVersion: 1,
      state: 'active',
      scope: {
        accountId: PRODUCTS_ACCOUNT,
        bucket: 'reports',
        jurisdiction: 'default',
        permission: 'read',
      },
      issuedBy: { kind: 'operator_user', id: 'fixture-operator' },
      handoffAt: record.handoffAt,
    });
    expect(JSON.stringify(listed)).not.toContain(issued.credentials.secretAccessKey);

    const event = audit.events.find(({ action }) => action === 'r2.grant.issued')!;
    expect(event.actor).toEqual(ACTOR);
    expect(event.metadata).toMatchObject({
      issuer: 'cloudflare',
      keyVersion: 1,
      scope: {
        accountId: PRODUCTS_ACCOUNT,
        bucket: 'reports',
        jurisdiction: 'default',
        permission: 'read',
      },
      actor: { kind: 'operator_user', id: 'fixture-operator' },
    });
    expect(JSON.stringify(event)).not.toContain(issued.credentials.secretAccessKey);
  });

  test('rotation issues the next version and keeps the old key until its revoke confirms', async () => {
    const { r2, keys, fixture } = start();
    const first = await r2.issue(WORKSPACE, ACTOR, keyRequest());
    const rotated = await r2.rotate(WORKSPACE, ACTOR, first.key.id);
    expect(rotated.key).toMatchObject({
      keyVersion: 2,
      rotatedFrom: first.key.id,
      issuer: 'cloudflare',
      state: 'active',
    });
    expect(rotated.key.accessKeyId).not.toBe(first.key.accessKeyId);
    expect(rotated.credentials.secretAccessKey).toMatch(/^[a-f0-9]{64}$/u);
    const old = (await r2.list(WORKSPACE)).find(({ id }) => id === first.key.id)!;
    expect(old).toMatchObject({
      state: 'retiring',
      supersededBy: rotated.key.id,
      revokedAt: null,
    });
    expect(fixture.state.tokens.map(({ id }) => id).sort()).toEqual(
      [first.key.accessKeyId, rotated.key.accessKeyId].sort(),
    );

    const revoked = await r2.revoke(WORKSPACE, ACTOR, first.key.id);
    expect(revoked.state).toBe('revoked');
    expect(revoked.revokedAt).toBeString();
    expect(fixture.state.tokens.map(({ id }) => id)).toEqual([rotated.key.accessKeyId]);
    expect(keys.rows.find(({ id }) => id === rotated.key.id)!.revokedAt).toBeNull();
  });

  test('a rotation whose record write fails revokes the new token and keeps the old grant', async () => {
    const { r2, keys, fixture } = start();
    const first = await r2.issue(WORKSPACE, ACTOR, keyRequest());
    keys.failInsert = true;
    await expect(r2.rotate(WORKSPACE, ACTOR, first.key.id)).rejects.toThrow(
      'key store unavailable',
    );
    expect(fixture.state.tokens.map(({ id }) => id)).toEqual([first.key.accessKeyId]);
    const old = keys.rows.find(({ id }) => id === first.key.id)!;
    expect(old).toMatchObject({ keyVersion: 1, revokedAt: null });
    expect(old.supersededBy).toBeUndefined();
    expect(old.pendingToken).toBeUndefined();
    expect(old.rotateRequestedAt).toBeUndefined();
  });

  test('an unconfirmed rotation rollback is reconciled by the next rotation', async () => {
    const { r2, keys, fixture } = start();
    const first = await r2.issue(WORKSPACE, ACTOR, keyRequest());
    keys.failInsert = true;
    fixture.state.fail('DELETE /accounts/' + PRODUCTS_ACCOUNT + '/tokens/');
    await expect(r2.rotate(WORKSPACE, ACTOR, first.key.id)).rejects.toThrow(
      'key store unavailable',
    );
    const old = keys.rows.find(({ id }) => id === first.key.id)!;
    expect(old.pendingToken).toBeDefined();
    expect(fixture.state.tokens).toHaveLength(2);

    const rotated = await r2.rotate(WORKSPACE, ACTOR, first.key.id);
    expect(rotated.key.keyVersion).toBe(2);
    expect(fixture.state.tokens.map(({ id }) => id)).toEqual([
      first.key.accessKeyId,
      rotated.key.accessKeyId,
    ]);
    expect(keys.rows.find(({ id }) => id === first.key.id)!.pendingToken).toBeUndefined();
  });

  test('a rotation whose audit write fails revokes the new token and keeps the old grant', async () => {
    const { r2, keys, fixture, audit } = start();
    const first = await r2.issue(WORKSPACE, ACTOR, keyRequest());
    audit.failNext = true;
    await expect(r2.rotate(WORKSPACE, ACTOR, first.key.id)).rejects.toThrow('audit unavailable');
    expect(fixture.state.tokens.map(({ id }) => id)).toEqual([first.key.accessKeyId]);
    const old = keys.rows.find(({ id }) => id === first.key.id)!;
    expect(old).toMatchObject({ keyVersion: 1, revokedAt: null });
    expect(old.supersededBy).toBeUndefined();
    const next = keys.rows.find(({ id }) => id !== first.key.id)!;
    expect(next.revokedAt).toBeString();
  });

  test('a key with an unconfirmed revoke cannot rotate', async () => {
    const { r2, fixture, audit } = start();
    const issued = await r2.issue(WORKSPACE, ACTOR, keyRequest());
    fixture.state.keepTokenOnDelete = true;
    await expect(r2.revoke(WORKSPACE, ACTOR, issued.key.id)).rejects.toThrow(
      'Cloudflare did not confirm the revoke',
    );
    await expect(r2.rotate(WORKSPACE, ACTOR, issued.key.id)).rejects.toThrow('unconfirmed revoke');
    expect(
      audit.events.find(({ action }) => action === 'r2.grant.lifecycle-conflict')!.metadata,
    ).toMatchObject({ operation: 'rotate', outcome: 'lost' });
  });

  test('a rotate that loses the version race creates no token and fails cleanly', async () => {
    const { r2, keys, fixture, audit } = start();
    const issued = await r2.issue(WORKSPACE, ACTOR, keyRequest());
    let revoked: Awaited<ReturnType<typeof r2.revoke>> | undefined;
    // Interleave a full revoke inside rotate's read-then-write window.
    keys.beforeUpdate = async (patch) => {
      if (patch.pendingToken !== undefined)
        revoked = await r2.revoke(WORKSPACE, ACTOR, issued.key.id);
    };
    await expect(r2.rotate(WORKSPACE, ACTOR, issued.key.id)).rejects.toThrow(
      'grant changed while rotation was starting',
    );
    expect(revoked?.revokedAt).toBeString();
    // The winner revoked the original token; the loser wrote no second one.
    expect(fixture.state.tokens).toHaveLength(0);
    const record = keys.rows.find(({ id }) => id === issued.key.id)!;
    expect(record.revokedAt).toBeString();
    expect(record.pendingToken).toBeUndefined();
    const conflict = audit.events.find(({ action }) => action === 'r2.grant.lifecycle-conflict')!;
    expect(conflict.metadata).toMatchObject({
      operation: 'rotate',
      attemptedVersion: 1,
      outcome: 'lost',
    });
  });

  test('a revoke that loses the version race never deletes the rotated token', async () => {
    const { r2, keys, fixture, audit } = start();
    const issued = await r2.issue(WORKSPACE, ACTOR, keyRequest());
    let rotated: Awaited<ReturnType<typeof r2.rotate>> | undefined;
    // Interleave a full rotate inside revoke's read-then-write window.
    keys.beforeUpdate = async (patch) => {
      if (patch.revokeRequestedAt !== undefined)
        rotated = await r2.rotate(WORKSPACE, ACTOR, issued.key.id);
    };
    await expect(r2.revoke(WORKSPACE, ACTOR, issued.key.id)).rejects.toThrow(
      'grant changed while revoking it',
    );
    expect(rotated?.key.accessKeyId).toBeString();
    // The loser must not mis-reconcile the winner's new key.
    expect(fixture.state.tokens.map(({ id }) => id).sort()).toEqual(
      [issued.key.accessKeyId, rotated!.key.accessKeyId].sort(),
    );
    const record = keys.rows.find(({ id }) => id === issued.key.id)!;
    expect(record.revokedAt).toBeNull();
    expect(record.supersededBy).toBe(rotated!.key.id);
    const conflict = audit.events.find(({ action }) => action === 'r2.grant.lifecycle-conflict')!;
    expect(conflict.metadata).toMatchObject({
      operation: 'revoke',
      attemptedVersion: 1,
      outcome: 'lost',
    });
  });

  test('a revoke refuses to reconcile a rotation that is still in flight', async () => {
    const { r2, keys, audit } = start();
    const issued = await r2.issue(WORKSPACE, ACTOR, keyRequest());
    const record = keys.rows[0]!;
    await keys.updateLifecycle(WORKSPACE, record.id, record.version, {
      rotateRequestedAt: new Date().toISOString(),
      pendingToken: {
        accountId: PRODUCTS_ACCOUNT,
        name: 'Ostia in-flight rotation',
        resource: 'com.cloudflare.edge.r2.bucket.' + PRODUCTS_ACCOUNT + '_default_reports',
        groupId: READ_GROUP_ID,
        expiresAt: new Date(Date.now() + 86_400_000).toISOString().replace(/\.\d{3}Z$/u, 'Z'),
        startedAt: Date.now(),
      },
    });
    await expect(r2.revoke(WORKSPACE, ACTOR, issued.key.id)).rejects.toThrow(
      'rotation is in progress',
    );
    expect(
      audit.events.find(({ action }) => action === 'r2.grant.lifecycle-conflict')!.metadata,
    ).toMatchObject({ operation: 'revoke', attemptedVersion: 2, outcome: 'lost' });
  });

  test('a rotate refused by a revoke in progress is audited as a conflict', async () => {
    const { r2, keys, audit } = start();
    const issued = await r2.issue(WORKSPACE, ACTOR, keyRequest());
    const record = keys.rows[0]!;
    await keys.updateLifecycle(WORKSPACE, record.id, record.version, {
      revokeRequestedAt: new Date().toISOString(),
    });
    await expect(r2.rotate(WORKSPACE, ACTOR, issued.key.id)).rejects.toThrow('revoke in progress');
    expect(
      audit.events.find(({ action }) => action === 'r2.grant.lifecycle-conflict')!.metadata,
    ).toMatchObject({ operation: 'rotate', attemptedVersion: 2, outcome: 'lost' });
  });

  test('a revoke the provider did not confirm stays pending and a retry confirms it', async () => {
    const { r2, keys, fixture } = start();
    const issued = await r2.issue(WORKSPACE, ACTOR, keyRequest());
    fixture.state.keepTokenOnDelete = true;
    await expect(r2.revoke(WORKSPACE, ACTOR, issued.key.id)).rejects.toThrow(
      'Cloudflare did not confirm the revoke',
    );
    expect(keys.rows[0]).toMatchObject({ revokedAt: null, revocation: 'pending-provider' });
    expect(keys.rows[0]!.revokeRequestedAt).toBeString();

    fixture.state.keepTokenOnDelete = false;
    const retried = await r2.revoke(WORKSPACE, ACTOR, issued.key.id);
    expect(retried.revokedAt).toBeString();
    expect(retried.revokeConfirmedAt).toBeString();
    expect(retried.revocation).toBeUndefined();
  });
});

describe('R2 direct issue intents', () => {
  test('an ambiguous token POST timeout is recorded, not orphaned, and reconcile revokes it', async () => {
    const { r2, keys, fixture, audit } = start({}, 50);
    // Cloudflare creates the token, then the answer never arrives.
    fixture.state.createTokenThenFail = true;
    fixture.state.hang('POST /accounts/' + PRODUCTS_ACCOUNT + '/tokens');
    await expect(r2.issue(WORKSPACE, ACTOR, keyRequest())).rejects.toThrow(
      'Cloudflare could not issue the R2 key',
    );
    // No grant was registered, but the token exists upstream: the intent is
    // the only evidence and it must survive the failure.
    expect(keys.rows).toHaveLength(0);
    expect(keys.intents).toHaveLength(1);
    expect(keys.intents[0]).toMatchObject({
      id: keys.intents[0]!.id,
      status: 'unresolved',
      accountId: PRODUCTS_ACCOUNT,
      request: { bucket: 'reports', jurisdiction: 'default', permission: 'read' },
    });
    expect(keys.intents[0]!.error).toBeString();
    expect(fixture.state.tokens).toHaveLength(1);

    const result = await r2.reconcileIssues(WORKSPACE, ACTOR);
    expect(result).toEqual({ resolved: 1, unresolved: 0 });
    expect(fixture.state.tokens).toHaveLength(0);
    expect(keys.intents).toHaveLength(0);
    // Idempotent: a second reconcile has nothing left to resolve.
    expect(await r2.reconcileIssues(WORKSPACE, ACTOR)).toEqual({ resolved: 0, unresolved: 0 });

    const unresolved = audit.events.find(({ action }) => action === 'r2.grant.issue-unresolved')!;
    expect(unresolved.actor).toEqual(ACTOR);
    expect(unresolved.metadata).toMatchObject({
      issuer: 'cloudflare',
      keyVersion: 1,
      scope: {
        accountId: PRODUCTS_ACCOUNT,
        bucket: 'reports',
        jurisdiction: 'default',
        permission: 'read',
      },
      actor: { kind: 'operator_user', id: 'fixture-operator' },
      outcome: 'unresolved',
    });
    const reconciled = audit.events.find(({ action }) => action === 'r2.grant.issue-reconciled')!;
    expect(reconciled.metadata).toMatchObject({ outcome: 'revoked', keyVersion: 1 });
  });

  test('a successful issue clears its intent', async () => {
    const { r2, keys } = start();
    await r2.issue(WORKSPACE, ACTOR, keyRequest());
    expect(keys.rows).toHaveLength(1);
    expect(keys.intents).toHaveLength(0);
  });

  test('reconcile never revokes a token a grant already owns', async () => {
    const { r2, keys, fixture } = start();
    const issued = await r2.issue(WORKSPACE, ACTOR, keyRequest());
    const token = fixture.state.tokens[0]!;
    // Simulate a crash after the grant insert and before the intent was
    // cleared: the leftover intent names the registered token.
    await keys.saveIntent({
      id: issued.key.id,
      workspaceId: WORKSPACE,
      account: 'default',
      accountId: PRODUCTS_ACCOUNT,
      request: keyRequest(),
      intent: {
        accountId: PRODUCTS_ACCOUNT,
        name: token.name,
        resource: Object.keys(token.policies[0]!.resources)[0]!,
        groupId: token.policies[0]!.permission_groups[0]!.id,
        expiresAt: token.expires_on,
        startedAt: Date.now() - 1_000,
      },
      actorKind: ACTOR.kind,
      actorId: ACTOR.id,
      status: 'unresolved',
    });
    const result = await r2.reconcileIssues(WORKSPACE, ACTOR);
    expect(result).toEqual({ resolved: 1, unresolved: 0 });
    expect(fixture.state.tokens).toHaveLength(1);
    expect(keys.rows[0]!.revokedAt).toBeNull();
    expect(keys.intents).toHaveLength(0);
  });

  test('no token match after the evidence window closes as not created', async () => {
    const { r2, keys, audit } = start();
    await keys.saveIntent({
      id: '99999999-9999-4999-8999-999999999999',
      workspaceId: WORKSPACE,
      account: 'default',
      accountId: PRODUCTS_ACCOUNT,
      request: keyRequest(),
      intent: {
        accountId: PRODUCTS_ACCOUNT,
        name: 'Ostia never created',
        resource: 'com.cloudflare.edge.r2.bucket.' + PRODUCTS_ACCOUNT + '_default_reports',
        groupId: READ_GROUP_ID,
        expiresAt: new Date(Date.now() + 86_400_000).toISOString().replace(/\.\d{3}Z$/u, 'Z'),
        startedAt: Date.now() - 61_000,
      },
      actorKind: ACTOR.kind,
      actorId: ACTOR.id,
      status: 'unresolved',
    });
    const result = await r2.reconcileIssues(WORKSPACE, ACTOR);
    expect(result).toEqual({ resolved: 1, unresolved: 0 });
    expect(keys.intents).toHaveLength(0);
    expect(
      audit.events.find(({ action }) => action === 'r2.grant.issue-reconciled')!.metadata,
    ).toMatchObject({ outcome: 'not-created' });
  });

  test('a reconcile whose token revoke is unconfirmed keeps the intent', async () => {
    const { r2, keys, fixture } = start({}, 50);
    fixture.state.createTokenThenFail = true;
    fixture.state.hang('POST /accounts/' + PRODUCTS_ACCOUNT + '/tokens');
    await expect(r2.issue(WORKSPACE, ACTOR, keyRequest())).rejects.toThrow(
      'Cloudflare could not issue the R2 key',
    );
    expect(keys.intents).toHaveLength(1);
    // The provider accepts the delete but the token stays listed: the intent
    // must survive so the next reconcile can finish the revoke.
    fixture.state.keepTokenOnDelete = true;
    expect(await r2.reconcileIssues(WORKSPACE, ACTOR)).toEqual({ resolved: 0, unresolved: 1 });
    expect(fixture.state.tokens).toHaveLength(1);
    expect(keys.intents[0]!.status).toBe('unresolved');
    fixture.state.keepTokenOnDelete = false;
    expect(await r2.reconcileIssues(WORKSPACE, ACTOR)).toEqual({ resolved: 1, unresolved: 0 });
    expect(fixture.state.tokens).toHaveLength(0);
    expect(keys.intents).toHaveLength(0);
  });
});

describe('R2 new-bucket Runs', () => {
  test('the checked-in catalog disables the new-bucket path', async () => {
    const { bucketRuns, catalog } = start();
    expect(catalog.paths()['new-bucket'].status).toBe('disabled');
    expect(catalog.paths()['new-bucket'].reason).toContain('measured R2 allowance');
    await expect(bucketRuns(catalog).start(WORKSPACE, ACTOR, runRequest())).rejects.toBeInstanceOf(
      R2PathDisabledError,
    );
  });

  test('a token failure after the bucket is created compensates token and bucket', async () => {
    const { bucketRuns, enabledCatalog, fixture, server, runs } = start();
    // The token POST fails ambiguously but the token exists upstream.
    fixture.state.createTokenThenFail = true;
    fixture.state.fail('POST /accounts/' + PRODUCTS_ACCOUNT + '/tokens');
    const { run } = await bucketRuns(enabledCatalog).start(WORKSPACE, ACTOR, runRequest());
    expect(run.status).toBe('compensated');
    expect(run.bucketCreated).toBe(false);
    expect(run.steps.map(({ stage, outcome }) => stage + '/' + outcome)).toEqual(
      expect.arrayContaining([
        'Bucket/Created',
        'Execution/Failed',
        'Access key/Revoked',
        'Compensation/Confirmed',
      ]),
    );
    expect(fixture.state.buckets.some(({ name }) => name === 'run-bucket')).toBe(false);
    expect(fixture.state.tokens).toHaveLength(0);
    expect(
      server.requests.some(
        ({ method, path }) => method === 'DELETE' && path.endsWith('/r2/buckets/run-bucket'),
      ),
    ).toBe(true);
    expect(
      server.requests.some(({ method, path }) => method === 'DELETE' && path.includes('/tokens/')),
    ).toBe(true);
    expect([...runs.rows.values()][0]!.status).toBe('compensated');
  });

  test('a token failure with no token evidence stays unresolved after reconcile', async () => {
    const { bucketRuns, enabledCatalog, fixture } = start();
    fixture.state.fail('POST /accounts/' + PRODUCTS_ACCOUNT + '/tokens');
    const { run } = await bucketRuns(enabledCatalog).start(WORKSPACE, ACTOR, runRequest());
    expect(run.status).toBe('unresolved');
    expect(run.bucketCreated).toBe(false);
    expect(run.error).toBeString();
    const reconciled = await bucketRuns(enabledCatalog).reconcile(WORKSPACE, ACTOR, run.id);
    expect(reconciled.status).toBe('unresolved');
  });

  test('an unconfirmed cleanup leaves the Run unresolved; reconcile resolves it', async () => {
    const { bucketRuns, enabledCatalog, fixture, runs } = start();
    fixture.state.createTokenThenFail = true;
    fixture.state.fail('POST /accounts/' + PRODUCTS_ACCOUNT + '/tokens');
    fixture.state.fail('DELETE /accounts/' + PRODUCTS_ACCOUNT + '/r2/buckets/run-bucket');
    const { run } = await bucketRuns(enabledCatalog).start(WORKSPACE, ACTOR, runRequest());
    expect(run.status).toBe('unresolved');
    expect(run.bucketCreated).toBe(true);
    expect(run.error).toBeString();
    expect(fixture.state.buckets.some(({ name }) => name === 'run-bucket')).toBe(true);

    fixture.state.clearFaults();
    const reconciled = await bucketRuns(enabledCatalog).reconcile(WORKSPACE, ACTOR, run.id);
    expect(reconciled.status).toBe('compensated');
    expect(reconciled.bucketCreated).toBe(false);
    expect(fixture.state.buckets.some(({ name }) => name === 'run-bucket')).toBe(false);
    expect([...runs.rows.values()][0]!.status).toBe('compensated');
  });

  test('a bucket that already exists is never deleted by compensation', async () => {
    const { bucketRuns, enabledCatalog, fixture, server } = start({ buckets: ['run-bucket'] });
    const { run } = await bucketRuns(enabledCatalog).start(WORKSPACE, ACTOR, runRequest());
    expect(run.status).toBe('failed');
    expect(run.bucketCreated).toBe(false);
    expect(run.error).toContain('already exists');
    expect(fixture.state.buckets.some(({ name }) => name === 'run-bucket')).toBe(true);
    expect(
      server.requests.some(
        ({ method, path }) => method === 'DELETE' && path.endsWith('/r2/buckets/run-bucket'),
      ),
    ).toBe(false);
    expect(fixture.state.tokens).toHaveLength(0);
  });

  test('an ambiguous bucket create is never reported compensated and never deletes the bucket', async () => {
    const { bucketRuns, enabledCatalog, fixture, server } = start();
    fixture.state.createBucketThenFail = true;
    fixture.state.fail('POST /accounts/' + PRODUCTS_ACCOUNT + '/r2/buckets');
    const { run } = await bucketRuns(enabledCatalog).start(WORKSPACE, ACTOR, runRequest());
    expect(run.status).toBe('unresolved');
    expect(run.bucketCreated).toBe(false);
    expect(run.steps.map(({ stage, outcome }) => stage + '/' + outcome)).toContain(
      'Bucket/Unverified',
    );
    expect(fixture.state.buckets.some(({ name }) => name === 'run-bucket')).toBe(true);
    expect(
      server.requests.some(
        ({ method, path }) => method === 'DELETE' && path.endsWith('/r2/buckets/run-bucket'),
      ),
    ).toBe(false);

    // Once the bucket is gone, a reconcile can close the Run.
    fixture.state.buckets = fixture.state.buckets.filter(({ name }) => name !== 'run-bucket');
    const reconciled = await bucketRuns(enabledCatalog).reconcile(WORKSPACE, ACTOR, run.id);
    expect(reconciled.status).toBe('compensated');
    expect(reconciled.bucketCreated).toBe(false);
    expect(reconciled.steps.map(({ stage, outcome }) => stage + '/' + outcome)).toContain(
      'Bucket/Absent',
    );
  });

  test('a bucket already gone counts as a confirmed delete', async () => {
    const { bucketRuns, enabledCatalog, fixture } = start();
    fixture.state.createTokenThenFail = true;
    fixture.state.fail('POST /accounts/' + PRODUCTS_ACCOUNT + '/tokens');
    fixture.state.fail('DELETE /accounts/' + PRODUCTS_ACCOUNT + '/r2/buckets/run-bucket');
    const { run } = await bucketRuns(enabledCatalog).start(WORKSPACE, ACTOR, runRequest());
    expect(run.status).toBe('unresolved');
    expect(run.bucketCreated).toBe(true);

    // Someone removed the bucket outside the Run; the provider now says 404.
    fixture.state.buckets = fixture.state.buckets.filter(({ name }) => name !== 'run-bucket');
    const reconciled = await bucketRuns(enabledCatalog).reconcile(WORKSPACE, ACTOR, run.id);
    expect(reconciled.status).toBe('compensated');
    expect(reconciled.bucketCreated).toBe(false);
  });

  test('a repeated launch is idempotent and never creates a second bucket', async () => {
    const { bucketRuns, enabledCatalog, fixture } = start();
    const request = runRequest();
    const first = await bucketRuns(enabledCatalog).start(WORKSPACE, ACTOR, request);
    const second = await bucketRuns(enabledCatalog).start(WORKSPACE, ACTOR, request);
    expect(second.run.id).toBe(first.run.id);
    expect(fixture.state.buckets.filter(({ name }) => name === 'run-bucket')).toHaveLength(1);
  });

  test('a key record failure inside a Run leaves the token to compensation, not orphaned', async () => {
    const { bucketRuns, enabledCatalog, fixture, keys } = start();
    keys.failInsert = true;
    const { run } = await bucketRuns(enabledCatalog).start(WORKSPACE, ACTOR, runRequest());
    expect(run.status).toBe('compensated');
    expect(keys.rows).toHaveLength(0);
    expect(fixture.state.tokens).toHaveLength(0);
    expect(fixture.state.buckets.some(({ name }) => name === 'run-bucket')).toBe(false);
  });

  test('a crash after the key record but before its Run checkpoint leaves no active key', async () => {
    const { bucketRuns, enabledCatalog, fixture, runs, keys } = start();
    runs.failKeyRegistration = true;
    const { run } = await bucketRuns(enabledCatalog).start(WORKSPACE, ACTOR, runRequest());
    expect(run.status).toBe('compensated');
    expect(fixture.state.tokens).toHaveLength(0);
    expect(fixture.state.buckets.some(({ name }) => name === 'run-bucket')).toBe(false);
    expect(keys.rows).toHaveLength(1);
    expect(keys.rows[0]!.revokedAt).toBeString();
    expect(keys.rows[0]!.revokeConfirmedAt).toBeString();
  });

  test('a completed Run issues the key and can reconcile nothing', async () => {
    const { bucketRuns, enabledCatalog, runs } = start();
    const launch = await bucketRuns(enabledCatalog).start(WORKSPACE, ACTOR, runRequest());
    expect(launch.run.status).toBe('completed');
    expect(launch.credentials?.secretAccessKey).toMatch(/^[a-f0-9]{64}$/u);
    expect(launch.run.keyId).toBeString();
    expect([...runs.rows.values()][0]!.tokenId).toBeString();
  });
});

const url = process.env.DATABASE_URL;
const WORKSPACE_B = '22222222-2222-4222-8222-222222222222';

describe.skipIf(!url)('Cloudflare R2 stores against PostgreSQL', () => {
  let db: TestDatabase;
  let database: SqlDatabase;

  beforeAll(async () => {
    db = await createTestDatabase(url!);
    await db.applyMigrations();
    await db.seed('0001_two_workspaces.sql');
    database = new SqlDatabase(db.url);
  }, 120_000);

  afterAll(async () => {
    await database?.close();
    await db?.drop();
  }, 60_000);

  const keyRecord = (workspaceId: string): R2KeyRecord => ({
    id: '33333333-3333-4333-8333-333333333333',
    workspaceId,
    account: 'default',
    accountId: 'a'.repeat(32),
    bucket: 'store-bucket',
    jurisdiction: 'default',
    permission: 'read',
    label: 'store fixture',
    expiresAt: '2027-01-01T00:00:00.000Z',
    accessKeyId: 'f'.repeat(32),
    endpoint: 'https://' + 'a'.repeat(32) + '.r2.cloudflarestorage.com',
    createdAt: '2026-12-16T00:00:00.000Z',
    revokedAt: null,
    issuer: 'cloudflare',
    keyVersion: 1,
    version: 1,
  });

  const runRecord = (workspaceId: string): R2RunRecord => ({
    id: '44444444-4444-4444-8444-444444444444',
    workspaceId,
    fingerprint: 'fixture-fingerprint',
    status: 'running',
    account: 'default',
    accountId: 'a'.repeat(32),
    bucket: 'store-bucket',
    jurisdiction: 'default',
    permission: 'read',
    label: 'store fixture',
    expiresAt: '2027-01-01T00:00:00.000Z',
    steps: [],
    bucketCreated: false,
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
    version: 1,
  });

  test('the new tables force row-level security', async () => {
    const rows = (await db.sql.unsafe(
      "SELECT relname, relforcerowsecurity FROM pg_class WHERE relname IN ('cloudflare_r2_keys', 'cloudflare_r2_runs') ORDER BY relname",
    )) as Array<{ relname: string; relforcerowsecurity: boolean }>;
    expect(rows).toEqual([
      { relname: 'cloudflare_r2_keys', relforcerowsecurity: true },
      { relname: 'cloudflare_r2_runs', relforcerowsecurity: true },
    ]);
  });

  test('the key and Run stores round-trip under the Workspace scope', async () => {
    const keys = new PostgresR2KeyStore(database);
    const runs = new PostgresR2RunStore(database);
    const key = await keys.insert(keyRecord(WORKSPACE));
    expect((await keys.list(WORKSPACE)).map(({ id }) => id)).toEqual([key.id]);
    expect(await keys.get(WORKSPACE, key.id)).toMatchObject({ bucket: 'store-bucket' });
    expect(await keys.get(WORKSPACE_B, key.id)).toBeUndefined();
    expect(await keys.list(WORKSPACE_B)).toEqual([]);
    const revoked = await keys.updateLifecycle(WORKSPACE, key.id, key.version, {
      revokedAt: '2026-12-16T01:00:00.000Z',
      revokeConfirmedAt: '2026-12-16T01:00:00.000Z',
    });
    expect(revoked?.revokedAt).toBe('2026-12-16T01:00:00.000Z');
    expect(revoked?.revokeConfirmedAt).toBe('2026-12-16T01:00:00.000Z');
    expect(revoked?.version).toBe(key.version + 1);
    expect(
      await keys.updateLifecycle(WORKSPACE, key.id, key.version, {
        revocation: 'pending-provider',
      }),
    ).toBeUndefined();
    expect(await keys.findByAccessKeyId(WORKSPACE, key.accessKeyId)).toMatchObject({
      id: key.id,
      keyVersion: 1,
    });

    const created = await runs.create(runRecord(WORKSPACE));
    expect(created.created).toBe(true);
    const second = await runs.create({
      ...runRecord(WORKSPACE),
      id: '55555555-5555-4555-8555-555555555555',
    });
    expect(second.created).toBe(false);
    expect(second.record.id).toBe(created.record.id);
    expect(await runs.get(WORKSPACE_B, created.record.id)).toBeUndefined();
    expect(
      await runs.update(WORKSPACE, created.record.id, 2, { status: 'compensated' }),
    ).toBeUndefined();
    const updated = await runs.update(WORKSPACE, created.record.id, 1, {
      status: 'compensated',
      tokenId: 'f'.repeat(32),
    });
    expect(updated).toMatchObject({ status: 'compensated', version: 2, tokenId: 'f'.repeat(32) });
    const cleared = await runs.update(WORKSPACE, created.record.id, 2, { tokenId: undefined });
    expect(cleared?.tokenId).toBeUndefined();
  });

  test('the token intent store keeps one write until it is reconciled', async () => {
    const keys = new PostgresR2KeyStore(database);
    const saved = await keys.saveIntent({
      id: '77777777-7777-4777-8777-777777777777',
      workspaceId: WORKSPACE,
      account: 'default',
      accountId: 'a'.repeat(32),
      request: {
        bucket: 'store-bucket',
        jurisdiction: 'default',
        permission: 'read',
        label: 'store intent',
        expiresAt: '2027-01-01T00:00:00.000Z',
      },
      intent: {
        accountId: 'a'.repeat(32),
        name: 'Ostia store intent',
        resource: 'com.cloudflare.edge.r2.bucket.' + 'a'.repeat(32) + '_default_store-bucket',
        groupId: '1'.repeat(32),
        expiresAt: '2027-01-01T00:00:00Z',
        startedAt: Date.now(),
      },
      actorKind: 'operator_user',
      actorId: 'fixture-operator',
      status: 'pending',
    });
    expect(await keys.getIntent(WORKSPACE_B, saved.id)).toBeUndefined();
    expect(await keys.listIntents(WORKSPACE, 'pending')).toHaveLength(1);
    const marked = await keys.updateIntent(WORKSPACE, saved.id, saved.version, {
      status: 'unresolved',
      error: 'timeout',
    });
    expect(marked).toMatchObject({
      status: 'unresolved',
      error: 'timeout',
      version: saved.version + 1,
    });
    expect(
      await keys.updateIntent(WORKSPACE, saved.id, saved.version, { status: 'pending' }),
    ).toBeUndefined();
    await keys.clearIntent(WORKSPACE, saved.id);
    expect(await keys.listIntents(WORKSPACE)).toEqual([]);
  });

  test('grant lifecycle audit is recorded in the issuing Workspace only', async () => {
    const fixture = cloudflareProductsFixture();
    const server = serveFake(fixture.handler);
    servers.push(server);
    const http = new CloudflareProductsHttp({
      fetch: server.fetch,
      baseUrl: `${server.origin}/client/v4`,
    });
    const access = new CloudflareProductAccess({
      read: async () => CONNECTION,
    } as unknown as CloudflareConnectionStore);
    const keys = new PostgresR2KeyStore(database);
    const r2 = new R2Access(access, http, keys, new AuditLog(database));
    const issued = await r2.issue(WORKSPACE, ACTOR, keyRequest());
    await r2.rotate(WORKSPACE, ACTOR, issued.key.id);

    // The test role is a superuser, which bypasses RLS; read as the app role
    // to prove the audit trail is Workspace-scoped.
    await db.createAppRole();
    const read = async (workspaceId: string) =>
      (await db.sql.begin(async (tx) => {
        await tx.unsafe('SET LOCAL ROLE ostia_app');
        await tx.unsafe("SELECT set_config('app.workspace_id', $1, true)", [workspaceId]);
        return (await tx.unsafe(
          "SELECT action, metadata, actor_kind, actor_id FROM audit_events WHERE action LIKE 'r2.grant.%' ORDER BY action",
        )) as Array<{
          action: string;
          metadata: Record<string, unknown>;
          actor_kind: string;
          actor_id: string;
        }>;
      })) ?? [];
    const rows = await read(WORKSPACE);
    expect(rows.map(({ action }) => action)).toEqual(['r2.grant.issued', 'r2.grant.rotated']);
    for (const row of rows) {
      expect(row.actor_kind).toBe('operator_user');
      expect(row.actor_id).toBe('fixture-operator');
      expect(row.metadata).toMatchObject({
        issuer: 'cloudflare',
        keyVersion: expect.any(Number),
        scope: {
          accountId: PRODUCTS_ACCOUNT,
          bucket: 'reports',
          jurisdiction: 'default',
          permission: 'read',
        },
        actor: { kind: 'operator_user', id: 'fixture-operator' },
      });
    }
    expect(await read(WORKSPACE_B)).toEqual([]);
  });

  test('the application role sees only the current Workspace', async () => {
    const keys = new PostgresR2KeyStore(database);
    await keys.insert({ ...keyRecord(WORKSPACE), id: '66666666-6666-4666-8666-666666666666' });
    await db.createAppRole();
    await db.sql.begin(async (tx) => {
      await tx.unsafe('SET LOCAL ROLE ostia_app');
      await tx.unsafe("SELECT set_config('app.workspace_id', $1, true)", [WORKSPACE]);
      const rows = (await tx.unsafe('SELECT workspace_id FROM cloudflare_r2_keys')) as Array<{
        workspace_id: string;
      }>;
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every(({ workspace_id }) => workspace_id === WORKSPACE)).toBe(true);
      expect(
        await tx.unsafe('SELECT id FROM cloudflare_r2_keys WHERE workspace_id = $1', [WORKSPACE_B]),
      ).toEqual([]);
    });
    await db.sql.begin(async (tx) => {
      await tx.unsafe('SET LOCAL ROLE ostia_app');
      expect(await tx.unsafe('SELECT id FROM cloudflare_r2_keys')).toEqual([]);
    });
  });
});
