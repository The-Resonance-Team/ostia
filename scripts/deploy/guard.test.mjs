import { describe, expect, test } from 'bun:test';
import { verifyProductionGuard, verifyStagingEvidence } from './guard.mjs';
import { buildStagingEvidence } from './record-staging.mjs';

const SHA = 'b'.repeat(40);
const OTHER_SHA = 'c'.repeat(40);
const DIGEST = 'sha256:' + 'd'.repeat(64);
const OTHER_DIGEST = 'sha256:' + 'e'.repeat(64);
const NOW = Date.parse('2026-12-18T12:00:00.000Z');

function evidence(overrides = {}) {
  return {
    schemaVersion: 1,
    environment: 'staging',
    sha: SHA,
    sourceDigest: DIGEST,
    deployed: true,
    smoke: { ok: true },
    recordedAt: '2026-12-18T11:00:00.000Z',
    ...overrides,
  };
}

function production(overrides = {}) {
  return verifyProductionGuard({
    environment: 'production',
    eventName: 'workflow_dispatch',
    evidence: evidence(),
    sha: SHA,
    sourceDigest: DIGEST,
    now: NOW,
    ...overrides,
  });
}

describe('production deploy guard', () => {
  test('passes for fresh staging evidence of the same candidate', () => {
    expect(production()).toEqual([]);
  });

  test('blocks without staging evidence', () => {
    expect(production({ evidence: undefined }).join('\n')).toContain('staging evidence is missing');
  });

  test('blocks evidence for another commit', () => {
    expect(production({ evidence: evidence({ sha: OTHER_SHA }) }).join('\n')).toContain(
      'not ' + SHA,
    );
  });

  test('blocks when staging did not deploy', () => {
    expect(production({ evidence: evidence({ deployed: false }) }).join('\n')).toContain(
      'staging did not deploy',
    );
  });

  test('blocks when staging smoke failed', () => {
    expect(production({ evidence: evidence({ smoke: { ok: false } }) }).join('\n')).toContain(
      'staging smoke did not pass',
    );
  });

  test('blocks when the source digest differs from the candidate', () => {
    expect(production({ evidence: evidence({ sourceDigest: OTHER_DIGEST }) }).join('\n')).toContain(
      'does not match the candidate',
    );
  });

  test('blocks stale staging evidence', () => {
    const stale = evidence({ recordedAt: '2026-12-01T00:00:00.000Z' });
    expect(production({ evidence: stale }).join('\n')).toContain('older than 168 hours');
  });

  test('blocks evidence timestamped in the future', () => {
    const future = evidence({ recordedAt: '2026-12-20T00:00:00.000Z' });
    expect(production({ evidence: future }).join('\n')).toContain('in the future');
  });

  test('blocks a non-manual production trigger', () => {
    expect(production({ eventName: 'workflow_run' }).join('\n')).toContain('manual dispatch');
  });

  test('blocks a non-production environment', () => {
    expect(production({ environment: 'staging' }).join('\n')).toContain(
      'only applies to production',
    );
  });

  test('blocks a short commit', () => {
    expect(
      production({ sha: 'abc123', evidence: evidence({ sha: 'abc123' }) }).join('\n'),
    ).toContain('40-character');
  });

  test('blocks an unsupported evidence schema', () => {
    expect(production({ evidence: evidence({ schemaVersion: 2 }) }).join('\n')).toContain(
      'unsupported schema version',
    );
  });

  test('blocks evidence recorded for another environment', () => {
    expect(production({ evidence: evidence({ environment: 'production' }) }).join('\n')).toContain(
      'not staging',
    );
  });

  test('staging evidence alone does not require a dispatch', () => {
    expect(
      verifyStagingEvidence({ evidence: evidence(), sha: SHA, sourceDigest: DIGEST, now: NOW }),
    ).toEqual([]);
  });
});

describe('staging evidence', () => {
  test('records only what actually happened', () => {
    const recorded = buildStagingEvidence({
      sha: SHA,
      sourceDigest: DIGEST,
      deployed: false,
      smokeOk: false,
      recordedAt: '2026-12-18T11:00:00.000Z',
      runId: '42',
      workflow: 'deploy',
    });
    expect(recorded).toMatchObject({
      schemaVersion: 1,
      environment: 'staging',
      sha: SHA,
      sourceDigest: DIGEST,
      deployed: false,
      smoke: { ok: false },
      runId: '42',
    });
  });

  test('refuses a short commit or a malformed source digest', () => {
    expect(() =>
      buildStagingEvidence({ sha: 'abc', sourceDigest: DIGEST, deployed: true, smokeOk: true }),
    ).toThrow('40-character');
    expect(() =>
      buildStagingEvidence({ sha: SHA, sourceDigest: 'none', deployed: true, smokeOk: true }),
    ).toThrow('sourceDigest');
  });
});
