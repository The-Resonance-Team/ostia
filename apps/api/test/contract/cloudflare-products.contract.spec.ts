import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { R2AccessKeyRequest, R2BucketPolicy } from '@ostia/contracts';
import type { CloudflareStoredConnection } from '../../src/modules/cloudflare/connection/token';
import type { CloudflareConnectionStore } from '../../src/modules/cloudflare/connection/connection-store';
import type { AuditActor } from '../../src/platform/identity/principal';
import { CloudflareProductAccess } from '../../src/modules/cloudflare/products/product-access';
import { CloudflareProductsHttp } from '../../src/modules/cloudflare/products/product-http';
import { CloudflareInventoryService } from '../../src/modules/cloudflare/products/product-inventory';
import { R2Access } from '../../src/modules/cloudflare/products/r2-access';
import { json, serveFake, type FakeServer } from '../support/fake-server';
import { MemoryAuditor, MemoryR2KeyStore } from '../support/memory-r2';

/**
 * The Cloudflare product contract over the Wave 0 redacted fixtures.
 *
 * Every provider answer the test serves comes from fixtures/migration/wave0
 * (credentials.plaintext.json for the connection document, the recorded
 * provider responses for R2, D1 and KV) or is an obviously fake synthetic
 * envelope for the token lifecycle. No real host, account or secret appears.
 */

const FIXTURE_ROOT = fileURLToPath(
  new URL('../../../../fixtures/migration/wave0/', import.meta.url),
);
function fixture<T>(path: string): T {
  return JSON.parse(readFileSync(FIXTURE_ROOT + path, 'utf8')) as T;
}

type CredentialsFixture = {
  cloudflare: Record<
    string,
    { storage?: { cloudflareApiToken?: string; cloudflareAccountId?: string } }
  >;
};
type BucketsFixture = {
  success: boolean;
  result: {
    buckets: {
      name: string;
      creation_date: string;
      location?: string;
      storage_class?: string;
      jurisdiction?: string;
    }[];
  };
  result_info?: Record<string, unknown>;
};
type D1Fixture = {
  success: boolean;
  result: { uuid: string; name: string; created_at: string; num_tables: number }[];
  result_info?: Record<string, unknown>;
};
type KvFixture = {
  success: boolean;
  result: { id: string; title: string }[];
  result_info?: Record<string, unknown>;
};

const credentials = fixture<CredentialsFixture>('credentials/credentials.plaintext.json');
const r2Buckets = fixture<BucketsFixture>('provider-responses/cloudflare-r2-buckets.json');
const d1Databases = fixture<D1Fixture>('provider-responses/cloudflare-d1-list.json');
const kvNamespaces = fixture<KvFixture>('provider-responses/cloudflare-kv-namespaces.json');

const ACCOUNT = credentials.cloudflare.default!.storage!.cloudflareAccountId!;
const ACCOUNT_B = credentials.cloudflare['fixture-account']!.storage!.cloudflareAccountId!;
const TOKEN = credentials.cloudflare.default!.storage!.cloudflareApiToken!;
const TOKEN_B = credentials.cloudflare['fixture-account']!.storage!.cloudflareApiToken!;
const TOKEN_ID = 'f'.repeat(32);
const TOKEN_B_ID = 'e'.repeat(32);
const READ_GROUP_ID = '1'.repeat(32);
const WRITE_GROUP_ID = '2'.repeat(32);

const WORKSPACE = '11111111-1111-4111-8111-111111111111';
const ACTOR: AuditActor = { kind: 'operator_user', id: 'fixture-operator' };

type StoredToken = {
  id: string;
  name: string;
  issued_on: string;
  expires_on: string;
  policies: unknown[];
};

/**
 * Serves the recorded redacted provider responses for the read surface and a
 * minimal, fake token lifecycle for grants. It records created tokens so a
 * revoke can be observed to remove exactly one.
 */
function cloudflareFixture() {
  const tokens: StoredToken[] = [];
  let created = 0;
  const handler = async (request: Request, url: URL): Promise<Response> => {
    const authorization = (request.headers.get('authorization') ?? '').replace(/^Bearer /u, '');
    if (authorization !== TOKEN)
      return json(
        { success: false, errors: [{ code: 10000, message: 'Authentication error' }] },
        401,
      );
    const path = url.pathname.replace(/^\/client\/v4/u, '');
    const method = request.method;
    const account = `/accounts/${ACCOUNT}`;

    if (method === 'GET' && path === `${account}/r2/buckets`) return json(r2Buckets);
    if (method === 'GET' && path === `${account}/r2/buckets/${r2Buckets.result.buckets[0]!.name}`)
      return json({ success: true, result: r2Buckets.result.buckets[0] });
    if (method === 'GET' && path === `${account}/d1/database`) return json(d1Databases);
    if (method === 'GET' && path === `${account}/storage/kv/namespaces`) return json(kvNamespaces);

    if (method === 'GET' && path === `${account}/tokens/permission_groups`) {
      const name = url.searchParams.get('name') ?? '';
      if (!name.includes('Bucket Item')) return json({ success: true, result: [] });
      return json({
        success: true,
        result: [{ id: name.includes('Write') ? WRITE_GROUP_ID : READ_GROUP_ID, name }],
      });
    }
    if (path === `${account}/tokens`) {
      if (method === 'GET')
        return json({ success: true, result: tokens, result_info: { page: 1, total_pages: 1 } });
      if (method === 'POST') {
        const body = (await request.json()) as Omit<StoredToken, 'id' | 'issued_on'>;
        created += 1;
        const token: StoredToken = {
          ...body,
          id: (created + 4).toString(16).padStart(2, '0').repeat(16),
          issued_on: new Date().toISOString(),
        };
        tokens.push(token);
        return json({
          success: true,
          result: { id: token.id, value: `fixture-token-value-${created}` },
        });
      }
    }
    const tokenPath = path.match(/^\/accounts\/[^/]+\/tokens\/([^/]+)$/u);
    if (tokenPath) {
      const id = tokenPath[1]!;
      const found = tokens.find((token) => token.id === id);
      if (method === 'GET')
        return found
          ? json({ success: true, result: found })
          : json({ success: false, errors: [{ code: 1000, message: 'token not found' }] }, 404);
      if (method === 'DELETE') {
        if (!found)
          return json({ success: false, errors: [{ code: 1000, message: 'not found' }] }, 404);
        tokens.splice(tokens.indexOf(found), 1);
        return json({ success: true, result: null });
      }
    }
    return json(
      { success: false, errors: [{ code: 404, message: `unsupported ${method} ${path}` }] },
      404,
    );
  };
  return { handler, tokens };
}

const connection: CloudflareStoredConnection = {
  tokens: [
    {
      id: TOKEN_ID,
      token: TOKEN,
      accounts: [ACCOUNT],
      primaryAccountId: ACCOUNT,
      permissions: { [ACCOUNT]: 4 },
    },
    {
      id: TOKEN_B_ID,
      token: TOKEN_B,
      accounts: [ACCOUNT_B],
      primaryAccountId: ACCOUNT_B,
      permissions: { [ACCOUNT_B]: 4 },
    },
  ],
  accounts: [
    { id: ACCOUNT, account: 'default', name: 'Redacted Cloud' },
    { id: ACCOUNT_B, account: 'fixture-account', name: 'Redacted Work Cloud' },
  ],
};

const servers: FakeServer[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.stop();
});

function start() {
  const fixtureHandler = cloudflareFixture();
  const server = serveFake(fixtureHandler.handler);
  servers.push(server);
  const http = new CloudflareProductsHttp({
    fetch: server.fetch,
    baseUrl: `${server.origin}/client/v4`,
  });
  const connectionStore = { read: async () => connection } as unknown as CloudflareConnectionStore;
  const access = new CloudflareProductAccess(connectionStore);
  const keys = new MemoryR2KeyStore();
  const audit = new MemoryAuditor();
  return {
    server,
    tokens: fixtureHandler.tokens,
    access,
    keys,
    audit,
    inventory: new CloudflareInventoryService(access, http),
    r2: new R2Access(access, http, keys, audit),
  };
}

const keyRequest = (overrides: Partial<R2AccessKeyRequest> = {}): R2AccessKeyRequest => ({
  bucket: r2Buckets.result.buckets[0]!.name,
  jurisdiction: 'default',
  permission: 'read',
  label: 'contract key',
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  ...overrides,
});

describe('Cloudflare products contract over the redacted fixtures', () => {
  test('the recorded R2, D1 and KV answers page through the product inventory', async () => {
    const { inventory } = start();
    const r2 = await inventory.one(WORKSPACE, ACTOR, 'r2');
    expect(r2.state).toBe('ok');
    expect(r2.resources.map(({ name }) => name)).toEqual(
      r2Buckets.result.buckets.map(({ name }) => name),
    );
    expect(r2.resources[0]!.metadata).toMatchObject({
      Location: r2Buckets.result.buckets[0]!.location,
      'Storage class': r2Buckets.result.buckets[0]!.storage_class,
    });
    const d1 = await inventory.one(WORKSPACE, ACTOR, 'd1');
    expect(d1.resources.map(({ name }) => name)).toEqual(
      d1Databases.result.map(({ name }) => name),
    );
    const kv = await inventory.one(WORKSPACE, ACTOR, 'kv');
    expect(kv.resources.map(({ name }) => name)).toEqual(
      kvNamespaces.result.map(({ title }) => title),
    );
  });

  test('the redacted connection document covers both recorded accounts', async () => {
    const { access } = start();
    expect(await access.resolve(WORKSPACE, ACTOR, 'default')).toMatchObject({
      account: 'default',
      accountId: ACCOUNT,
    });
    expect(await access.resolve(WORKSPACE, ACTOR, 'fixture-account')).toMatchObject({
      account: 'fixture-account',
      accountId: ACCOUNT_B,
    });
  });

  test('the R2 grant lifecycle runs end to end against the fixtures', async () => {
    const { r2, keys, audit, tokens } = start();
    const policy: R2BucketPolicy = await r2.policy(WORKSPACE, ACTOR, {
      bucket: r2Buckets.result.buckets[0]!.name,
      jurisdiction: 'default',
    });
    expect(policy.bucketReadable).toBe(true);
    expect(policy.permissionGroups).toContainEqual({
      permission: 'read',
      name: 'Workers R2 Storage Bucket Item Read',
      groupId: READ_GROUP_ID,
      state: 'available',
    });

    const issued = await r2.issue(WORKSPACE, ACTOR, keyRequest());
    expect(issued.key).toMatchObject({
      issuer: 'cloudflare',
      keyVersion: 1,
      state: 'active',
      scope: {
        accountId: ACCOUNT,
        bucket: r2Buckets.result.buckets[0]!.name,
        jurisdiction: 'default',
        permission: 'read',
      },
      issuedBy: { kind: 'operator_user', id: 'fixture-operator' },
    });
    expect(issued.key.handoffAt).toBeString();
    expect(issued.credentials.secretAccessKey).toMatch(/^[a-f0-9]{64}$/u);

    const rotated = await r2.rotate(WORKSPACE, ACTOR, issued.key.id);
    expect(rotated.key).toMatchObject({
      keyVersion: 2,
      rotatedFrom: issued.key.id,
      state: 'active',
    });
    expect(tokens.map(({ id }) => id)).toContain(issued.key.accessKeyId);
    expect(tokens.map(({ id }) => id)).toContain(rotated.key.accessKeyId);

    const revoked = await r2.revoke(WORKSPACE, ACTOR, issued.key.id);
    expect(revoked.state).toBe('revoked');
    expect(tokens.map(({ id }) => id)).not.toContain(issued.key.accessKeyId);

    expect(audit.events.map(({ action }) => action)).toEqual([
      'r2.grant.issued',
      'r2.grant.rotated',
      'r2.grant.revoked',
    ]);
    for (const event of audit.events) {
      expect(event.metadata).toMatchObject({
        issuer: 'cloudflare',
        keyVersion: expect.any(Number),
        scope: { accountId: ACCOUNT },
        actor: { kind: 'operator_user', id: 'fixture-operator' },
      });
    }
    expect(JSON.stringify(keys.rows)).not.toContain(issued.credentials.secretAccessKey);
    expect(JSON.stringify(audit.events)).not.toContain(issued.credentials.secretAccessKey);
  });
});
