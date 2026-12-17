import { describe, expect, test } from 'bun:test';
import type { OracleCloudAccountSummary } from '@ostia/contracts';
import { failureSummary, failureTone, principalLabel, scopeLabel, serviceRows } from './model';

describe('Oracle Cloud workspace model', () => {
  test('labels the root explicitly and a child by its OCID', () => {
    expect(
      scopeLabel({ tenancy: 'ocid1.tenancy.oc1..a', compartment: 'ocid1.tenancy.oc1..a' }),
    ).toBe('Tenancy root');
    expect(
      scopeLabel({ tenancy: 'ocid1.tenancy.oc1..a', compartment: 'ocid1.compartment.oc1..b' }),
    ).toBe('ocid1.compartment.oc1..b');
  });

  test('only 401/403 are rejections', () => {
    expect(failureTone('unauthorized')).toBe('rejected');
    expect(failureTone('forbidden')).toBe('rejected');
    for (const kind of ['rate-limited', 'timeout', 'malformed', 'upstream', 'network'] as const)
      expect(failureTone(kind)).toBe('ambiguous');
  });

  test('summarizes failures by tone', () => {
    expect(
      failureSummary([
        { service: 'compute', kind: 'forbidden', message: 'no' },
        { service: 'storage', kind: 'timeout', message: 'slow' },
        { service: 'network', kind: 'rate-limited', message: 'later' },
      ]),
    ).toEqual({ rejected: 1, ambiguous: 2 });
  });

  test('a principal label keeps only non-secret tails', () => {
    expect(
      principalLabel({ user: 'ocid1.user.oc1..abcdefgh', fingerprint: 'aa:bb:cc:dd:ee' }),
    ).toBe('abcdefgh · dd:ee');
  });

  test('service rows mark overridden connections', () => {
    const account: OracleCloudAccountSummary = {
      account: 'apps',
      configured: true,
      signing: {
        tenancy: 'ocid1.tenancy.oc1..a',
        user: 'ocid1.user.oc1..u',
        fingerprint: 'aa:bb:cc:dd:ee',
        region: 'ap-singapore-1',
      },
      scope: { tenancy: 'ocid1.tenancy.oc1..a', compartment: 'ocid1.tenancy.oc1..a', root: true },
      services: [
        {
          capability: 'storage',
          signing: {
            tenancy: 'ocid1.tenancy.oc1..a',
            user: 'ocid1.user.oc1..v',
            fingerprint: 'aa:bb:cc:dd:ff',
            region: 'us-ashburn-1',
          },
          scope: {
            tenancy: 'ocid1.tenancy.oc1..a',
            compartment: 'ocid1.compartment.oc1..c',
            root: false,
          },
          delegated: false,
          overridden: true,
        },
      ],
    };
    expect(serviceRows(account)).toEqual([
      {
        capability: 'storage',
        principal: 'r.oc1..v · dd:ff',
        scope: 'ocid1.compartment.oc1..c',
        overridden: true,
      },
    ]);
    expect(serviceRows(undefined)).toEqual([]);
  });
});
