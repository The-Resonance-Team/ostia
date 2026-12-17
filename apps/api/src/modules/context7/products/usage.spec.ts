import { describe, expect, test } from 'bun:test';
import {
  CONTEXT7_FREE_PLAN_REQUESTS,
  context7Allowance,
  context7Evidence,
  context7Headroom,
  context7UsageReport,
} from './usage';

const cutoff = Date.parse('2026-12-15T04:00:00.000Z');
const usage = {
  plan: 'free',
  usageResetsAt: '2027-01-01T00:00:00.000Z',
  member: { requests: 412, includedInPlan: 1_000 },
};

describe('Context7 usage', () => {
  test('verifies the free plan, the reviewed limit and a live window', () => {
    expect(context7Allowance(usage)).toMatchObject({ limit: 1_000, used: 412 });
    expect(context7Evidence(usage, cutoff)).toMatchObject({
      metric: 'requests',
      limit: CONTEXT7_FREE_PLAN_REQUESTS,
      used: 412,
      window: { kind: 'month', endsAt: '2027-01-01T00:00:00.000Z' },
    });
    expect(context7Headroom(context7Evidence(usage, cutoff))).toBe(58.8);
  });

  test('a different plan, limit or stale window is unverified', () => {
    expect(context7Evidence({ ...usage, plan: 'team' }, cutoff)).toBeUndefined();
    expect(
      context7Evidence({ ...usage, member: { requests: 1, includedInPlan: 20_000 } }, cutoff),
    ).toBeUndefined();
    expect(
      context7Evidence({ ...usage, usageResetsAt: '2026-12-14T00:00:00.000Z' }, cutoff),
    ).toBeUndefined();
    expect(
      context7Evidence({ ...usage, member: { requests: -1, includedInPlan: 1_000 } }, cutoff),
    ).toBeUndefined();
  });

  test('an unmeasured report keeps null numbers and its ledger', () => {
    expect(
      context7UsageReport('default', { ...usage, plan: 'team' }, cutoff, 'context7:teamspace:t'),
    ).toMatchObject({
      account: 'default',
      measured: false,
      plan: 'unknown',
      limit: null,
      used: null,
      headroomPercent: null,
      windowEndsAt: null,
      ledger: 'context7:teamspace:t',
    });
    expect(context7UsageReport('default', usage, cutoff, 'context7:teamspace:t')).toMatchObject({
      measured: true,
      plan: 'free',
      limit: 1_000,
      used: 412,
      headroomPercent: 58.8,
      windowEndsAt: '2027-01-01T00:00:00.000Z',
    });
  });
});
