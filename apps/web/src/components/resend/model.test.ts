import { describe, expect, test } from 'bun:test';
import type { FlowCatalog, QuotaReport } from '@ostia/contracts';
import { balancedEmailFlow, emailLabel, emailState, emailWindows, gateLabel } from './model';

function quota(overrides: Partial<QuotaReport> = {}): QuotaReport {
  return {
    provider: 'resend',
    account: 'default',
    capability: 'notifications',
    headroomPercent: 2,
    usage: null,
    headroom: 0.02,
    unknown: false,
    measurement: {
      source: 'fixture',
      observedAt: '2026-12-15T00:00:00.000Z',
      expiresAt: '2026-12-15T00:30:00.000Z',
      resetsAt: '2026-12-16T00:00:00.000Z',
      metrics: [
        {
          metric: 'email-daily',
          unit: 'emails',
          limit: 100,
          used: 98,
          remaining: 2,
          selfUsed: 0,
          window: { kind: 'day', endsAt: '2026-12-16T00:00:00.000Z' },
        },
        {
          metric: 'email-monthly',
          unit: 'emails',
          limit: 3_000,
          used: 2_980,
          remaining: 20,
          selfUsed: 0,
          window: { kind: 'month', endsAt: '2027-01-01T00:00:00.000Z' },
        },
      ],
    },
    ...overrides,
  };
}

const catalog: FlowCatalog = {
  revision: 2,
  flows: [
    {
      id: 'resend.email.balanced-control',
      label: 'Email · Balancer',
      status: 'disabled',
      reason: 'Requires verified independent quota pools and equivalent sender grants.',
      issuer: 'control',
      credential: 'direct',
      input: [],
      permissions: [],
      paths: {},
    },
  ],
};

describe('Resend workspace model', () => {
  test('both charged windows are shown with their own remaining count', () => {
    expect(emailWindows(quota())).toEqual([
      {
        metric: 'email-daily',
        limit: 100,
        used: 98,
        remaining: 2,
        windowEndsAt: '2026-12-16T00:00:00.000Z',
      },
      {
        metric: 'email-monthly',
        limit: 3_000,
        used: 2_980,
        remaining: 20,
        windowEndsAt: '2027-01-01T00:00:00.000Z',
      },
    ]);
    expect(emailWindows(undefined)).toEqual([]);
  });

  test('an unmeasured allowance is never shown as ready', () => {
    expect(emailState(undefined)).toBe('unavailable');
    expect(emailState(quota({ headroomPercent: null, unknown: true }))).toBe('unmeasured');
    expect(
      emailLabel(quota({ headroomPercent: null, unknown: true, reason: 'collector-error' })),
    ).toBe('collector-error');
    expect(emailState(quota())).toBe('low');
    expect(emailState(quota({ headroomPercent: 50 }))).toBe('ready');
    expect(emailState(quota({ headroomPercent: 0 }))).toBe('exhausted');
    expect(emailLabel(quota())).toBe('2% of the email allowance left');
  });

  test('the balanced email gate reads the catalog and stays disabled', () => {
    const flow = balancedEmailFlow(catalog);
    expect(flow?.id).toBe('resend.email.balanced-control');
    expect(gateLabel(flow)).toBe(
      'Requires verified independent quota pools and equivalent sender grants.',
    );
    expect(gateLabel(undefined)).toBe('Balanced email Flow is not in this catalog.');
  });
});
