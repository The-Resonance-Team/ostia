import { describe, expect, test } from 'bun:test';
import type { InventoryReport, QuotaReport } from '@ostia/contracts';
import {
  ledgerNote,
  teamspaceMetadata,
  teamspaceNames,
  usageLabel,
  usageState,
  windowLabel,
} from './model';

const inventory: InventoryReport = {
  resources: [
    { id: 'team-personal', kind: 'context7-account', name: 'Xiro', metadata: { Role: 'owner' } },
    { id: 'team-work', kind: 'context7-account', name: 'Acme', metadata: { Role: 'member' } },
  ],
  headroom: 58,
};

function quota(overrides: Partial<QuotaReport> = {}): QuotaReport {
  return {
    provider: 'context7',
    account: 'default',
    capability: 'ai',
    headroomPercent: 58,
    usage: null,
    headroom: 0.58,
    unknown: false,
    measurement: {
      source: 'fixture',
      observedAt: '2026-12-15T00:00:00.000Z',
      expiresAt: '2026-12-15T00:30:00.000Z',
      resetsAt: '2027-01-01T00:00:00.000Z',
      metrics: [
        {
          metric: 'requests',
          unit: 'requests',
          limit: 1_000,
          used: 412,
          remaining: 588,
          selfUsed: 0,
          window: { kind: 'month', endsAt: '2027-01-01T00:00:00.000Z' },
        },
      ],
    },
    ...overrides,
  };
}

describe('Context7 workspace model', () => {
  test('teamspaces come from the inventory, with their metadata', () => {
    expect(teamspaceNames(inventory)).toEqual(['Xiro', 'Acme']);
    expect(teamspaceNames(undefined)).toEqual([]);
    expect(teamspaceMetadata(inventory)).toEqual([[['Role', 'owner']], [['Role', 'member']]]);
  });

  test('an unmeasured allowance is never shown as ready', () => {
    expect(usageState(undefined)).toBe('unavailable');
    expect(usageState(quota({ headroomPercent: null, unknown: true }))).toBe('unmeasured');
    expect(
      usageLabel(quota({ headroomPercent: null, unknown: true, reason: 'collector-error' })),
    ).toBe('collector-error');
    expect(usageState(quota())).toBe('ready');
    expect(usageState(quota({ headroomPercent: 10 }))).toBe('low');
    expect(usageState(quota({ headroomPercent: 0 }))).toBe('exhausted');
    expect(usageLabel(quota())).toBe('58% of monthly requests left');
  });

  test('the window label is the earliest measured end', () => {
    expect(windowLabel(quota())).toBe('2027-01-01T00:00:00.000Z');
    expect(windowLabel(undefined)).toBeNull();
    expect(windowLabel(quota({ measurement: undefined }))).toBeNull();
  });

  test('the ledger note names one shared teamspace or several entitlements', () => {
    expect(ledgerNote([])).toMatch(/No verified teamspace/u);
    expect(ledgerNote(['Xiro'])).toBe('Every credential in Xiro shares one allowance ledger.');
    expect(ledgerNote(['Xiro', 'Acme'])).toBe(
      '2 teamspaces are separate entitlements, each with its own ledger.',
    );
  });
});
