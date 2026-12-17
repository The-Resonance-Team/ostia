import { describe, expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import type { OracleAccountDocument } from '../../src/modules/oracle-cloud/connection/account';
import { OracleCloudConnectionService } from '../../src/modules/oracle-cloud/connection/connection-service';
import {
  isOracleCloudAmbiguousFailure,
  isOracleCloudPermissionRejection,
  OracleCloudApiError,
  type OracleCloudFailureKind,
} from '../../src/modules/oracle-cloud/connection/errors';
import { OracleCloudInventoryService } from '../../src/modules/oracle-cloud/products/inventory';
import {
  ORACLE_FIXTURE,
  oracleUpstream,
  type OracleUpstreamScenario,
} from '../support/fixtures/oracle-cloud-upstream';

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

function document(overrides: Partial<OracleAccountDocument> = {}): OracleAccountDocument {
  return {
    account: 'apps',
    resourceTenancy: ORACLE_FIXTURE.tenancy,
    signing: {
      tenancy: ORACLE_FIXTURE.tenancy,
      user: ORACLE_FIXTURE.user,
      fingerprint: ORACLE_FIXTURE.fingerprint,
      privateKey,
      region: ORACLE_FIXTURE.region,
    },
    compartment: ORACLE_FIXTURE.tenancy,
    overrides: {},
    ...overrides,
  };
}

const inventory = (scenario: OracleUpstreamScenario, timeoutMs = 1_000) =>
  new OracleCloudInventoryService({
    fetch: oracleUpstream(scenario),
    timeoutMs,
    now: () => new Date('2026-12-17T00:00:00Z'),
  });

describe('OCI upstream replay', () => {
  test('a healthy answer returns the seeded instance and no failure', async () => {
    const report = await inventory('ok').inventory(document(), { capability: 'compute' });
    expect(report.partial).toBe(false);
    expect(report.resources.map(({ name }) => name)).toEqual([ORACLE_FIXTURE.instance.displayName]);
    expect(report.failures).toEqual([]);
  });

  test('401 and 403 are permission rejections in the report', async () => {
    for (const scenario of ['unauthorized', 'forbidden'] as const) {
      const report = await inventory(scenario).inventory(document(), { capability: 'compute' });
      expect(report.partial).toBe(true);
      expect(report.failures[0]?.kind).toBe(
        scenario === 'unauthorized' ? 'unauthorized' : 'forbidden',
      );
      expect(isOracleCloudPermissionRejection(failureOf(report.failures[0]))).toBe(true);
    }
  });

  test('a rate limit and a timeout stay ambiguous', async () => {
    const limited = await inventory('rate-limit').inventory(document(), { capability: 'compute' });
    expect(limited.failures[0]?.kind).toBe('rate-limited');
    expect(isOracleCloudAmbiguousFailure(failureOf(limited.failures[0]))).toBe(true);
    expect(isOracleCloudPermissionRejection(failureOf(limited.failures[0]))).toBe(false);
    const timedOut = await inventory('timeout', 10).inventory(document(), {
      capability: 'compute',
    });
    expect(timedOut.failures[0]?.kind).toBe('timeout');
    expect(isOracleCloudAmbiguousFailure(failureOf(timedOut.failures[0]))).toBe(true);
  });

  test('a partial answer keeps the bucket and reports the denied volume list', async () => {
    const report = await inventory('partial').inventory(document(), { capability: 'storage' });
    expect(report.partial).toBe(true);
    expect(report.resources.map(({ kind }) => kind)).toContain('object-storage-bucket');
    expect(report.failures.map(({ kind }) => kind)).toContain('forbidden');
    expect(report.warnings.join(' ')).toMatch(/block volumes/u);
  });

  test('the root compartment is explicit and a child is not the root', () => {
    const service = new OracleCloudConnectionService();
    const root = service.status(document());
    expect(root.scope).toEqual({
      tenancy: ORACLE_FIXTURE.tenancy,
      compartment: ORACLE_FIXTURE.tenancy,
      root: true,
    });
    const child = service.connect(document(), {
      account: 'apps',
      oracleOcid: ORACLE_FIXTURE.tenancy,
      oracleUserOcid: ORACLE_FIXTURE.user,
      oracleFingerprint: ORACLE_FIXTURE.fingerprint,
      oraclePrivateKey: privateKey,
      oracleRegion: ORACLE_FIXTURE.region,
      oracleCompartmentId: 'ocid1.compartment.oc1..child',
    });
    expect(child.status.scope.root).toBe(false);
  });

  test('one Account reads a service with its override principal and the rest with the default', async () => {
    const overrideUser = 'ocid1.user.oc1..delegate';
    const overrideFingerprint = `${'bb:'.repeat(15)}bb`;
    const seen: { path: string; user: string }[] = [];
    const fetch = (input: string, init?: RequestInit) => {
      const authorization = new Headers(init?.headers).get('authorization') ?? '';
      const user = /keyId="[^/]+\/([^/]+)\//u.exec(authorization)?.[1] ?? '';
      seen.push({ path: new URL(input).pathname, user });
      return oracleUpstream('ok')(input, init);
    };
    const account = document({
      overrides: {
        storage: { signing: { user: overrideUser, fingerprint: overrideFingerprint } },
      },
    });
    const report = await new OracleCloudInventoryService({ fetch }).inventory(account);
    expect(report.partial).toBe(false);
    const usersFor = (path: string) =>
      seen.filter((entry) => entry.path === path).map(({ user }) => user);
    expect(usersFor('/20160918/volumes')).toEqual([overrideUser]);
    expect(usersFor('/20160918/instances')).toEqual([ORACLE_FIXTURE.user]);
  });

  test('two Accounts of one tenancy each read with their own principal', async () => {
    const users: string[] = [];
    const fetch = (input: string, init?: RequestInit) => {
      const authorization = new Headers(init?.headers).get('authorization') ?? '';
      users.push(/keyId="[^/]+\/([^/]+)\//u.exec(authorization)?.[1] ?? '');
      return oracleUpstream('ok')(input, init);
    };
    const base = document();
    const first: OracleAccountDocument = {
      ...base,
      account: 'first',
      signing: {
        ...base.signing,
        user: 'ocid1.user.oc1..first',
        fingerprint: `${'11:'.repeat(15)}11`,
      },
    };
    const second: OracleAccountDocument = {
      ...base,
      account: 'second',
      signing: {
        ...base.signing,
        user: 'ocid1.user.oc1..second',
        fingerprint: `${'22:'.repeat(15)}22`,
      },
    };
    const service = new OracleCloudInventoryService({ fetch });
    expect((await service.inventory(first, { capability: 'compute' })).account).toBe('first');
    expect((await service.inventory(second, { capability: 'compute' })).account).toBe('second');
    expect(users).toEqual(['ocid1.user.oc1..first', 'ocid1.user.oc1..second']);
  });
});

/** Rebuild the classified error the report summarized, to test the classifier. */
function failureOf(failure: { kind: string; status?: number; message: string } | undefined) {
  return new OracleCloudApiError(failure?.kind as OracleCloudFailureKind, failure?.message ?? '', {
    ...(failure?.status === undefined ? {} : { status: failure.status }),
    service: 'compute',
  });
}
