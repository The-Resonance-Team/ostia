import { describe, expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import {
  parseOracleAccountDocument,
  resolveOracleServiceScope,
  serializeOracleAccountDocument,
  type OracleAccountDocument,
} from './account';

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const TENANCY = 'ocid1.tenancy.oc1..account';
const RESOURCE_TENANCY = 'ocid1.tenancy.oc1..resources';
const CHILD = 'ocid1.compartment.oc1..child';
const USER = 'ocid1.user.oc1..default';
const OTHER_USER = 'ocid1.user.oc1..delegate';
const FINGERPRINT = `${'aa:'.repeat(15)}aa`;
const OTHER_FINGERPRINT = `${'bb:'.repeat(15)}bb`;

function document(overrides: Partial<OracleAccountDocument> = {}): OracleAccountDocument {
  return {
    account: 'apps',
    resourceTenancy: TENANCY,
    signing: {
      tenancy: TENANCY,
      user: USER,
      fingerprint: FINGERPRINT,
      privateKey,
      region: 'ap-singapore-1',
    },
    compartment: TENANCY,
    overrides: {},
    ...overrides,
  };
}

describe('the stored Oracle Cloud document', () => {
  test('round-trips through serialization', () => {
    const parsed = parseOracleAccountDocument(serializeOracleAccountDocument(document()));
    expect(parsed.resourceTenancy).toBe(TENANCY);
    expect(parsed.signing.user).toBe(USER);
    expect(parsed.compartment).toBe(TENANCY);
  });

  test('rejects an unreadable document instead of dropping the key', () => {
    expect(() => parseOracleAccountDocument('{')).toThrow('Invalid shared Oracle Cloud connection');
    expect(() => parseOracleAccountDocument({ account: 'apps' })).toThrow(
      'Invalid shared Oracle Cloud connection',
    );
  });
});

describe('Service scope resolution (ADR 0018)', () => {
  test('an Account default resolves to its own principal and root scope', () => {
    const scope = resolveOracleServiceScope(document(), 'compute');
    expect(scope.signing.user).toBe(USER);
    expect(scope.resourceTenancy).toBe(TENANCY);
    expect(scope.root).toBe(true);
    expect(scope.delegated).toBe(false);
    expect(scope.overridden).toBe(false);
  });

  test('a replacement principal does not move the resource tenancy', () => {
    const scope = resolveOracleServiceScope(
      document({
        resourceTenancy: RESOURCE_TENANCY,
        compartment: RESOURCE_TENANCY,
        overrides: {
          storage: {
            signing: {
              tenancy: 'ocid1.tenancy.oc1..signing',
              user: OTHER_USER,
              fingerprint: OTHER_FINGERPRINT,
            },
          },
        },
      }),
      'storage',
    );
    expect(scope.signing.user).toBe(OTHER_USER);
    expect(scope.signing.tenancy).toBe('ocid1.tenancy.oc1..signing');
    expect(scope.resourceTenancy).toBe(RESOURCE_TENANCY);
    expect(scope.delegated).toBe(true);
    expect(scope.overridden).toBe(true);
  });

  test('a Service connection can name its resource tenancy and compartment', () => {
    const scope = resolveOracleServiceScope(
      document({
        overrides: {
          database: {
            resourceTenancy: TENANCY,
            compartment: CHILD,
            signing: { region: 'us-ashburn-1' },
          },
        },
      }),
      'database',
    );
    expect(scope.resourceTenancy).toBe(TENANCY);
    expect(scope.compartment).toBe(CHILD);
    expect(scope.root).toBe(false);
    expect(scope.region).toBe('us-ashburn-1');
  });

  test('the root stays explicit when an override selects the resource tenancy', () => {
    const scope = resolveOracleServiceScope(
      document({ overrides: { network: { compartment: TENANCY } } }),
      'network',
    );
    expect(scope.root).toBe(true);
    expect(scope.compartment).toBe(TENANCY);
  });
});
