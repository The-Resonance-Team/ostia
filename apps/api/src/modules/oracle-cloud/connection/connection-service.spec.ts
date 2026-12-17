import { describe, expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import type { OracleAccountDocument } from './account';
import { OracleCloudConnectionService, readOracleSigningKey } from './connection-service';

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const TENANCY = 'ocid1.tenancy.oc1..signing';
const OTHER_TENANCY = 'ocid1.tenancy.oc1..resources';
const CHILD = 'ocid1.compartment.oc1..child';
const USER = 'ocid1.user.oc1..default';
const OVERRIDE_USER = 'ocid1.user.oc1..override';
const FINGERPRINT = `${'aa:'.repeat(15)}aa`;
const OVERRIDE_FINGERPRINT = `${'bb:'.repeat(15)}bb`;
const REGION = 'ap-singapore-1';

const request = {
  account: 'apps',
  oracleOcid: TENANCY,
  oracleUserOcid: USER,
  oracleFingerprint: FINGERPRINT,
  oraclePrivateKey: privateKey,
  oracleRegion: REGION,
};

function connected(): OracleAccountDocument {
  return new OracleCloudConnectionService({ now: () => new Date('2026-12-17T00:00:00Z') }).connect(
    undefined,
    request,
  ).document;
}

describe('Oracle Cloud connection service', () => {
  test('a discovery signing key is validated before any request is built', () => {
    expect(() => readOracleSigningKey({ ...request, oracleRegion: 'evil.example.com/' })).toThrow(
      /commercial OCI region/u,
    );
    expect(() => readOracleSigningKey({ ...request, oraclePrivateKey: 'not a key' })).toThrow(
      /RSA private key/u,
    );
    expect(readOracleSigningKey(request)).toMatchObject({ region: REGION, user: USER });
  });

  test('connect defaults the resource tenancy to the signing tenancy and the root explicitly', () => {
    const service = new OracleCloudConnectionService();
    const { document, status } = service.connect(undefined, request);
    expect(document.resourceTenancy).toBe(TENANCY);
    expect(document.compartment).toBe(TENANCY);
    expect(status.scope).toEqual({ tenancy: TENANCY, compartment: TENANCY, root: true });
    expect(status.configured).toBe(true);
  });

  test('connect keeps the resource tenancy on reconnect unless it is named', () => {
    const service = new OracleCloudConnectionService();
    const first = service.connect(undefined, { ...request, resourceTenancy: OTHER_TENANCY });
    const second = service.connect(first.document, request);
    expect(second.document.resourceTenancy).toBe(OTHER_TENANCY);
  });

  test('a signing principal in another tenancy is delegated, and the resource tenancy stays', () => {
    const service = new OracleCloudConnectionService();
    const { document } = service.connect(undefined, { ...request, resourceTenancy: OTHER_TENANCY });
    expect(service.resolve(document, 'compute').delegated).toBe(true);
    expect(service.resolve(document, 'compute').resourceTenancy).toBe(OTHER_TENANCY);
  });

  test('connect refuses a compartment from another tenancy', () => {
    const service = new OracleCloudConnectionService();
    expect(() =>
      service.connect(undefined, { ...request, oracleCompartmentId: 'ocid1.tenancy.oc1..other' }),
    ).toThrow(/root compartment must be this Account resource tenancy/u);
  });

  test('updateDefaults changes the region and compartment', () => {
    const service = new OracleCloudConnectionService();
    const { document } = service.updateDefaults(connected(), {
      oracleRegion: 'us-ashburn-1',
      oracleCompartmentId: CHILD,
    });
    expect(document.signing.region).toBe('us-ashburn-1');
    expect(document.compartment).toBe(CHILD);
    expect(service.status(document).scope.root).toBe(false);
  });

  test('a service override needs the signing user, fingerprint and key together', () => {
    const service = new OracleCloudConnectionService();
    expect(() =>
      service.setService(connected(), {
        account: 'apps',
        capability: 'storage',
        oracleUserOcid: OVERRIDE_USER,
      }),
    ).toThrow(/together/u);
  });

  test('one Account can carry two principals with different scopes (ADR 0018)', () => {
    const service = new OracleCloudConnectionService();
    const { document, status } = service.setService(connected(), {
      account: 'apps',
      capability: 'storage',
      oracleUserOcid: OVERRIDE_USER,
      oracleFingerprint: OVERRIDE_FINGERPRINT,
      oraclePrivateKey: privateKey,
      oracleRegion: 'us-ashburn-1',
    });
    expect(status.signing.user).toBe(OVERRIDE_USER);
    expect(status.overridden).toBe(true);
    const storage = service.resolve(document, 'storage');
    const compute = service.resolve(document, 'compute');
    expect(storage.signing.user).toBe(OVERRIDE_USER);
    expect(storage.region).toBe('us-ashburn-1');
    expect(compute.signing.user).toBe(USER);
    expect(compute.region).toBe(REGION);
    expect(storage.resourceTenancy).toBe(compute.resourceTenancy);
  });

  test('clearing a service override returns to the Account defaults', () => {
    const service = new OracleCloudConnectionService();
    const overridden = service.setService(connected(), {
      account: 'apps',
      capability: 'storage',
      oracleRegion: 'us-ashburn-1',
    }).document;
    const { document, status } = service.clearService(overridden, 'storage');
    expect(status.overridden).toBe(false);
    expect(service.resolve(document, 'storage').region).toBe(REGION);
  });

  test('the report never carries a private key', () => {
    const service = new OracleCloudConnectionService({
      now: () => new Date('2026-12-17T00:00:00Z'),
    });
    const report = service.report([connected()]);
    expect(report.checkedAt).toBe('2026-12-17T00:00:00.000Z');
    expect(JSON.stringify(report)).not.toContain('PRIVATE KEY');
    expect(report.accounts[0]?.services.map(({ capability }) => capability)).toContain('compute');
  });
});
