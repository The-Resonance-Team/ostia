import { describe, expect, mock, test } from 'bun:test';
import type { KeyLifecycle } from '../access-keys/key-lifecycle';
import type { CredentialAdapters } from '../credentials/credential-adapters';
import type { RedactionService } from '../credentials/redaction.service';
import type { QuotaTracker } from '../quotas/quota-tracker';
import type { Observations } from './observations';
import { QuotaSampler, samplerDue } from './quota-sampler';

function harness(configured: boolean, lastAttemptAt: string | null) {
  const recordCollector = mock(async () => {});
  const recordQuotas = mock(async () => {});
  const refresh = mock(async () => 0);
  const observations = {
    collector: async () =>
      lastAttemptAt === null
        ? null
        : { lastAttemptAt, lastSuccessAt: null, lastErrorAt: null, lastError: null },
    recordCollector,
    recordQuotas,
  } as unknown as Observations;
  const credentials = {
    accounts: () => ['default'],
    isConfigured: () => configured,
  } as unknown as CredentialAdapters;
  const keys = { reconcileRetired: async () => {} } as unknown as KeyLifecycle;
  const tracker = { refresh, snapshotsFor: async () => [] } as unknown as QuotaTracker;
  const redaction = { redact: (message: string) => message } as unknown as RedactionService;
  return {
    sampler: new QuotaSampler(tracker, credentials, observations, keys, redaction, {
      daily: async () => 0,
    } as import('../credentials/credential-checks').CredentialChecks),
    recordCollector,
    refresh,
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('samplerDue', () => {
  test('is due without an attempt, after the interval, and on an unreadable date', () => {
    const now = Date.parse('2026-12-15T04:00:00.000Z');
    expect(samplerDue(null, now)).toBe(true);
    expect(samplerDue(undefined, now)).toBe(true);
    expect(samplerDue('2026-12-15T03:55:00.000Z', now)).toBe(false);
    expect(samplerDue('2026-12-15T03:49:00.000Z', now)).toBe(true);
    expect(samplerDue('not-a-date', now)).toBe(true);
  });
});

describe('QuotaSampler boot capture', () => {
  test('captures at boot when an account is configured and nothing ran yet', async () => {
    const { sampler, recordCollector, refresh } = harness(true, null);
    try {
      sampler.onModuleInit();
      await settle();
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(recordCollector).toHaveBeenCalledTimes(1);
    } finally {
      sampler.onModuleDestroy();
    }
  });

  test('skips the boot capture when nothing is configured', async () => {
    const { sampler, recordCollector, refresh } = harness(false, null);
    try {
      sampler.onModuleInit();
      await settle();
      expect(refresh).not.toHaveBeenCalled();
      expect(recordCollector).not.toHaveBeenCalled();
    } finally {
      sampler.onModuleDestroy();
    }
  });

  test('skips the boot capture when the last attempt is recent', async () => {
    const { sampler, recordCollector, refresh } = harness(true, new Date().toISOString());
    try {
      sampler.onModuleInit();
      await settle();
      expect(refresh).not.toHaveBeenCalled();
      expect(recordCollector).not.toHaveBeenCalled();
    } finally {
      sampler.onModuleDestroy();
    }
  });
});
