import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deploymentReadiness } from './readiness.mjs';

const candidate = {
  OSTIA_ENVIRONMENT: 'staging',
  RELEASE_TAG: 'v1.2.3-rc.1',
  RELEASE_SHA: 'a'.repeat(40),
  OSTIA_API_URL: 'https://api.staging.example.com',
  DATABASE_CONFIGURED: 'true',
};

test('a release tag replaces the toggle but does not override hosting policy', () => {
  const result = deploymentReadiness(candidate, () => true);
  expect(result.enabled).toBe(false);
  expect(result.configured).toBe(true);
  expect(result.missing).toEqual(['CLOUDFLARE_CONTAINERS_PAID_APPROVAL']);
});

test('an absent, malformed or wrong-environment tag cannot configure a target', () => {
  for (const RELEASE_TAG of ['', 'main', 'v1.2.3', 'v01.2.3-rc.1']) {
    expect(deploymentReadiness({ ...candidate, RELEASE_TAG }, () => true).missing).toContain(
      'RELEASE_TAG',
    );
  }
});

test('preflight lists missing names without logging the supplied values', () => {
  const result = deploymentReadiness(
    {
      ...candidate,
      DATABASE_CONFIGURED: 'false',
      OSTIA_API_URL: 'https://example.invalid/fixture-private',
    },
    () => false,
  );
  expect(result.enabled).toBe(false);
  expect(result.missing).toEqual([
    'DATABASE_URL',
    'OSTIA_API_URL',
    'infra/staging/deploy.sh',
    'CLOUDFLARE_CONTAINERS_PAID_APPROVAL',
  ]);
  expect(JSON.stringify(result)).not.toContain('fixture-private');
});

test('a configured target still needs a free-compatible hosting decision', () => {
  const staging = (path) => path === 'infra/staging/deploy.sh';
  expect(deploymentReadiness(candidate, staging)).toEqual({
    configured: true,
    enabled: false,
    missing: ['CLOUDFLARE_CONTAINERS_PAID_APPROVAL'],
  });
  expect(
    deploymentReadiness({ ...candidate, OSTIA_ENVIRONMENT: 'production' }, staging).configured,
  ).toBe(false);
  for (const url of [
    '',
    'http://staging.example.com',
    'https://user:pass@staging.example.com',
    'https://staging.example.invalid',
    'https://staging.example.invalid.',
  ]) {
    expect(deploymentReadiness({ ...candidate, OSTIA_API_URL: url }, staging).configured).toBe(
      false,
    );
  }
  expect(() =>
    deploymentReadiness({ ...candidate, OSTIA_ENVIRONMENT: 'other' }, staging),
  ).toThrow();
});

test('CLI blocks migration for an empty adapter or a directory and never runs the adapter', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ostia-preflight-'));
  const adapter = join(dir, 'infra/staging/deploy.sh');
  const output = join(dir, 'output');
  const summary = join(dir, 'summary');
  const run = (overrides = {}) => {
    writeFileSync(output, '');
    writeFileSync(summary, '');
    const result = Bun.spawnSync([process.execPath, join(import.meta.dir, 'readiness.mjs')], {
      cwd: dir,
      env: { ...candidate, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, ...overrides },
    });
    return [result.exitCode, readFileSync(output, 'utf8').trim()];
  };
  try {
    mkdirSync(adapter, { recursive: true });
    expect(run()).toEqual([1, 'enabled=false']);
    rmSync(adapter, { recursive: true });
    writeFileSync(adapter, '');
    expect(run()).toEqual([1, 'enabled=false']);
    expect(readFileSync(summary, 'utf8')).toContain('infra/staging/deploy.sh');
    writeFileSync(adapter, 'touch adapter-ran\n');
    expect(run()).toEqual([1, 'enabled=false']);
    expect(existsSync(join(dir, 'adapter-ran'))).toBe(false);
    expect(run({ RELEASE_TAG: '' })).toEqual([1, 'enabled=false']);
    expect(run({ OSTIA_ENVIRONMENT: 'production', RELEASE_TAG: 'v1.2.3' })).toEqual([
      1,
      'enabled=false',
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
