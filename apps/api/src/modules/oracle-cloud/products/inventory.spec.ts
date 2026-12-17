import { describe, expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import type { OracleAccountDocument } from '../connection/account';
import type { OracleCloudFetch } from '../connection/http';
import { OracleCloudInventoryService } from './inventory';

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const TENANCY = 'ocid1.tenancy.oc1..fixture';
const CHILD = 'ocid1.compartment.oc1..child';
const DEFAULT_USER = 'ocid1.user.oc1..default';
const OVERRIDE_USER = 'ocid1.user.oc1..override';
const DEFAULT_FINGERPRINT = `${'aa:'.repeat(15)}aa`;
const OVERRIDE_FINGERPRINT = `${'bb:'.repeat(15)}bb`;
const REGION = 'ap-singapore-1';

function document(): OracleAccountDocument {
  return {
    account: 'apps',
    resourceTenancy: TENANCY,
    signing: {
      tenancy: TENANCY,
      user: DEFAULT_USER,
      fingerprint: DEFAULT_FINGERPRINT,
      privateKey,
      region: REGION,
    },
    compartment: TENANCY,
    overrides: {},
  };
}

function userId(init?: RequestInit): string {
  const authorization = new Headers(init?.headers).get('authorization') ?? '';
  const match = /keyId="([^"]+)"/u.exec(authorization);
  return match?.[1]?.split('/')[1] ?? '';
}

function routed(handler: (url: URL, user: string) => Response | undefined): OracleCloudFetch {
  return async (input, init) => {
    const url = new URL(input);
    const answer = handler(url, userId(init));
    if (answer !== undefined) return answer;
    return new Response(JSON.stringify([]));
  };
}

const service = (fetch: OracleCloudFetch, timeoutMs = 1_000) =>
  new OracleCloudInventoryService({
    fetch,
    timeoutMs,
    now: () => new Date('2026-12-17T00:00:00Z'),
  });

describe('OCI inventory', () => {
  test('one Account with two principals reads each service with its own key', async () => {
    const account: OracleAccountDocument = {
      ...document(),
      overrides: {
        storage: {
          signing: { user: OVERRIDE_USER, fingerprint: OVERRIDE_FINGERPRINT },
        },
      },
    };
    const seen: string[] = [];
    const fetch = routed((url, user) => {
      if (url.pathname === '/20160918/instances') {
        seen.push(`instances:${user}`);
        return user === DEFAULT_USER
          ? new Response(JSON.stringify({ message: 'denied' }), { status: 403 })
          : new Response(JSON.stringify([]));
      }
      if (url.pathname === '/20160918/volumes') {
        seen.push(`volumes:${user}`);
        return user === OVERRIDE_USER
          ? new Response(JSON.stringify([{ id: 'vol-1', displayName: 'data' }]))
          : new Response(JSON.stringify({ message: 'denied' }), { status: 403 });
      }
      if (url.pathname === '/n') return new Response(JSON.stringify('namespace'));
      return undefined;
    });
    const report = await service(fetch).inventory(account);
    expect(report.partial).toBe(true);
    expect(report.failures.map(({ service, kind }) => ({ service, kind }))).toContainEqual({
      service: 'compute',
      kind: 'forbidden',
    });
    expect(report.resources.map(({ kind, name }) => ({ kind, name }))).toContainEqual({
      kind: 'volume',
      name: 'data',
    });
    expect(seen).toContain('instances:' + DEFAULT_USER);
    expect(seen).toContain('volumes:' + OVERRIDE_USER);
  });

  test('a Service region override applies to its reads in a whole inventory', async () => {
    const account: OracleAccountDocument = {
      ...document(),
      overrides: { notifications: { signing: { region: 'us-ashburn-1' } } },
    };
    const seen: { path: string; host: string }[] = [];
    const fetch: OracleCloudFetch = async (input) => {
      const url = new URL(input);
      seen.push({ path: url.pathname, host: url.hostname });
      if (url.pathname === '/n') return new Response(JSON.stringify('namespace'));
      return new Response(JSON.stringify([]));
    };
    await service(fetch).inventory(account);
    expect(seen.find(({ path }) => path === '/20181201/topics')?.host).toBe(
      'notification.us-ashburn-1.oci.oraclecloud.com',
    );
    expect(seen.find(({ path }) => path === '/20160918/instances')?.host).toBe(
      'iaas.ap-singapore-1.oraclecloud.com',
    );
  });

  test('a Service compartment override applies to its reads in a whole inventory', async () => {
    const account: OracleAccountDocument = {
      ...document(),
      overrides: { storage: { compartment: CHILD } },
    };
    const seen: { path: string; compartment: string | null }[] = [];
    const fetch: OracleCloudFetch = async (input) => {
      const url = new URL(input);
      seen.push({ path: url.pathname, compartment: url.searchParams.get('compartmentId') });
      if (url.pathname === '/n') return new Response(JSON.stringify('namespace'));
      return new Response(JSON.stringify([]));
    };
    await service(fetch).inventory(account);
    expect(seen.find(({ path }) => path === '/20160918/volumes')?.compartment).toBe(CHILD);
    expect(seen.find(({ path }) => path === '/20160918/instances')?.compartment).toBe(TENANCY);
  });

  test('a failed bucket read keeps the volumes and warns', async () => {
    const fetch = routed((url) => {
      if (url.pathname === '/n') return new Response('{}', { status: 500 });
      if (url.pathname === '/20160918/volumes')
        return new Response(JSON.stringify([{ id: 'vol-1', displayName: 'data' }]));
      return undefined;
    });
    const report = await service(fetch).inventory(document(), { capability: 'storage' });
    expect(report.partial).toBe(true);
    expect(report.resources.map(({ kind }) => kind)).toContain('volume');
    expect(report.warnings.join(' ')).toMatch(/Object Storage buckets/u);
    expect(report.failures[0]?.kind).toBe('upstream');
  });

  test('a timeout is a partial failure, not an empty success', async () => {
    const fetch: OracleCloudFetch = async (input, init) => {
      if (new URL(input).pathname === '/20160918/instances') {
        const signal = init?.signal;
        return await new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(signal.reason));
        });
      }
      return new Response(JSON.stringify([]));
    };
    const report = await service(fetch, 10).inventory(document(), { capability: 'compute' });
    expect(report.partial).toBe(true);
    expect(report.failures[0]?.kind).toBe('timeout');
    expect(report.resources).toEqual([]);
  });

  test('a rate limit keeps its own kind', async () => {
    const fetch = routed((url) =>
      url.pathname === '/20160918/instances'
        ? new Response(JSON.stringify({ message: 'slow down' }), { status: 429 })
        : undefined,
    );
    const report = await service(fetch).inventory(document(), { capability: 'compute' });
    expect(report.failures[0]).toMatchObject({ kind: 'rate-limited', status: 429 });
  });

  test('the root compartment is explicit in the report', async () => {
    const fetch = routed(() => undefined);
    const root = await service(fetch).inventory(document(), { capability: 'compute' });
    expect(root.rootCompartment).toBe(true);
    expect(root.compartment).toBe(TENANCY);
    const child = await service(fetch).inventory(document(), {
      capability: 'compute',
      compartment: CHILD,
    });
    expect(child.rootCompartment).toBe(false);
    expect(child.compartment).toBe(CHILD);
  });

  test('pages the merged resources with an opaque cursor', async () => {
    const instances = Array.from({ length: 150 }, (_, index) => ({
      id: `instance-${index}`,
      displayName: `instance ${index}`,
    }));
    const fetch = routed((url) =>
      url.pathname === '/20160918/instances' ? new Response(JSON.stringify(instances)) : undefined,
    );
    const first = await service(fetch).inventory(document(), { capability: 'compute' });
    expect(first.resources).toHaveLength(100);
    expect(first.next).toBe('r:100');
    const second = await service(fetch).inventory(document(), {
      capability: 'compute',
      page: first.next,
    });
    expect(second.resources).toHaveLength(50);
    expect(second.next).toBeUndefined();
    expect(() => service(fetch)).not.toThrow();
    await expect(
      service(fetch).inventory(document(), { capability: 'compute', page: 'bad' }),
    ).rejects.toThrow('Invalid inventory cursor');
  });
});
