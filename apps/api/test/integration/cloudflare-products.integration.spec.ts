import { afterEach, describe, expect, test } from 'bun:test';
import type { R2AccessKeyRequest, R2BucketRunRequest } from '@ostia/contracts';
import { serveFake, type FakeServer } from '../support/fake-server';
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
import type {
  R2KeyRecord,
  R2KeyRevocationPatch,
  R2KeyStore,
} from '../../src/modules/cloudflare/products/r2-key-store';
import type {
  R2RunPatch,
  R2RunRecord,
  R2RunStore,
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

class MemoryKeyStore implements R2KeyStore {
  rows: R2KeyRecord[] = [];
  /** Makes the next insert fail, to prove a token is not leaked with no record. */
  failInsert = false;
  async insert(record: R2KeyRecord) {
    if (this.failInsert) {
      this.failInsert = false;
      throw new Error('key store unavailable');
    }
    this.rows.push(record);
    return record;
  }
  async get(workspaceId: string, id: string) {
    return this.rows.find((row) => row.workspaceId === workspaceId && row.id === id);
  }
  async list(workspaceId: string) {
    return this.rows.filter((row) => row.workspaceId === workspaceId);
  }
  async updateRevocation(workspaceId: string, id: string, patch: R2KeyRevocationPatch) {
    const index = this.rows.findIndex((row) => row.workspaceId === workspaceId && row.id === id);
    if (index < 0) return undefined;
    const row = this.rows[index]!;
    const next: R2KeyRecord = {
      ...row,
      ...(patch.revokedAt !== undefined && { revokedAt: patch.revokedAt }),
      ...(patch.revocation !== undefined
        ? { revocation: patch.revocation }
        : patch.revokedAt !== undefined
          ? { revocation: undefined }
          : {}),
    };
    this.rows[index] = next;
    return next;
  }
}

class MemoryRunStore implements R2RunStore {
  rows = new Map<string, R2RunRecord>();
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

function start(options: CloudflareProductsFixtureOptions = {}) {
  const fixture = cloudflareProductsFixture(options);
  const server = serveFake(fixture.handler);
  servers.push(server);
  const http = new CloudflareProductsHttp({
    fetch: server.fetch,
    baseUrl: `${server.origin}/client/v4`,
  });
  const access = new CloudflareProductAccess({
    read: async () => CONNECTION,
  } as unknown as CloudflareConnectionStore);
  const keys = new MemoryKeyStore();
  const runs = new MemoryRunStore();
  const r2 = new R2Access(access, http, keys);
  return {
    fixture,
    server,
    keys,
    runs,
    inventory: new CloudflareInventoryService(access, http),
    details: new CloudflareProductDetails(access, http),
    actions: new CloudflareProductActions(access, http),
    r2,
    bucketRuns: (catalog: R2ProductCatalog) =>
      new R2BucketRuns(access, http, r2, runs, keys, catalog),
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

  test('a repeated launch is idempotent and never creates a second bucket', async () => {
    const { bucketRuns, enabledCatalog, fixture } = start();
    const request = runRequest();
    const first = await bucketRuns(enabledCatalog).start(WORKSPACE, ACTOR, request);
    const second = await bucketRuns(enabledCatalog).start(WORKSPACE, ACTOR, request);
    expect(second.run.id).toBe(first.run.id);
    expect(fixture.state.buckets.filter(({ name }) => name === 'run-bucket')).toHaveLength(1);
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
