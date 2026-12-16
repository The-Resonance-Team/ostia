import { describe, expect, test } from 'bun:test';
import { Telemetry } from '../platform/telemetry';
import { ReadinessService, versionInfo, type ReadinessProbe } from './runtime-health';

const telemetry = () => new Telemetry({ sink: () => {} });

const probe = (
  name: string,
  required: boolean,
  state: 'ok' | 'skipped' | 'down',
): ReadinessProbe => ({
  name,
  required,
  async check() {
    return { state, detail: name + ' is ' + state };
  },
});

describe('versionInfo', () => {
  test('prefers the release environment and falls back to development', () => {
    expect(
      versionInfo(
        { GIT_SHA: 'abc123', OSTIA_ENV: 'staging', BUILT_AT: '2026-12-16T00:00:00Z' },
        '1.2.3',
      ),
    ).toEqual({
      name: '@ostia/api',
      version: '1.2.3',
      sha: 'abc123',
      environment: 'staging',
      builtAt: '2026-12-16T00:00:00Z',
    });
    expect(versionInfo({}, '1.2.3')).toMatchObject({
      sha: 'unknown',
      environment: 'development',
      builtAt: null,
    });
  });
});

describe('ReadinessService', () => {
  test('is ready when every configured dependency answers', async () => {
    const service = new ReadinessService(telemetry(), [
      probe('state', true, 'ok'),
      probe('proxy', false, 'skipped'),
    ]);
    const report = await service.report();
    expect(report.status).toBe('ok');
    expect(report.checks.map((check) => check.state)).toEqual(['ok', 'skipped']);
  });

  test('is degraded when a required dependency is down, even if another is skipped', async () => {
    const service = new ReadinessService(telemetry(), [
      probe('state', true, 'down'),
      probe('proxy', false, 'skipped'),
    ]);
    const report = await service.report();
    expect(report.status).toBe('degraded');
    expect(report.checks[0]).toMatchObject({ name: 'state', state: 'down', required: true });
  });

  test('a down optional dependency does not flip readiness', async () => {
    const service = new ReadinessService(telemetry(), [probe('proxy', false, 'down')]);
    expect((await service.report()).status).toBe('ok');
  });

  test('a throwing probe is a down check, not a crash', async () => {
    const service = new ReadinessService(telemetry(), [
      {
        name: 'state',
        required: true,
        check: async () => {
          throw new Error('connection refused');
        },
      },
    ]);
    const report = await service.report();
    expect(report.status).toBe('degraded');
    expect(report.checks[0]).toMatchObject({ state: 'down', detail: 'connection refused' });
  });
});
