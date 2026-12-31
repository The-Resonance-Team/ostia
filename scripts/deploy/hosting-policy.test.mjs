import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const scripts = import.meta.dir;
const sha = 'a'.repeat(40);

function target(run) {
  const dir = mkdtempSync(join(tmpdir(), 'ostia-hosting-'));
  mkdirSync(join(dir, 'infra/staging'), { recursive: true });
  mkdirSync(join(dir, 'bin'));
  // These executables stand in for the external CLIs; no real provider or
  // credentials can be reached even if the policy regresses.
  for (const name of ['cf', 'wrangler', 'vercel', 'flyctl']) {
    writeFileSync(
      join(dir, 'bin', name),
      '#!/bin/sh\nprintf "%s\\n" "$0 $*" >> provider-invoked\n',
      { mode: 0o755 },
    );
  }
  writeFileSync(join(dir, 'infra/staging/deploy.sh'), 'cf deploy\nvercel deploy\n');
  const env = {
    PATH: `${join(dir, 'bin')}:${process.env.PATH}`,
    OSTIA_ENVIRONMENT: 'staging',
    OSTIA_DEPLOY_ENABLED: 'true',
    OSTIA_API_URL: 'https://api.staging.example.com',
    DATABASE_CONFIGURED: 'true',
    RELEASE_SHA: sha,
    GITHUB_OUTPUT: join(dir, 'output'),
    GITHUB_STEP_SUMMARY: join(dir, 'summary'),
    DATABASE_URL: 'private-test-database-value',
  };
  try {
    run(dir, env);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('free-only preflight cannot authorize migration by enabling a configured target', () => {
  target((dir, env) => {
    const result = Bun.spawnSync([process.execPath, join(scripts, 'readiness.mjs')], {
      cwd: dir,
      env,
    });
    expect(result.exitCode).toBe(1);
    expect(readFileSync(env.GITHUB_OUTPUT, 'utf8')).toContain('enabled=false');
    expect(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8')).toContain(
      'CLOUDFLARE_CONTAINERS_PAID_APPROVAL',
    );
    expect(result.stderr.toString()).not.toContain(env.DATABASE_URL);
  });
});

test('direct deployment cannot bypass free-only preflight or invoke a provider', () => {
  target((dir, env) => {
    const result = Bun.spawnSync([process.execPath, join(scripts, 'deploy.mjs')], {
      cwd: dir,
      env,
    });
    expect(result.exitCode).toBe(1);
    expect(existsSync(join(dir, 'provider-invoked'))).toBe(false);
    expect(result.stderr.toString()).toContain('CLOUDFLARE_CONTAINERS_PAID_APPROVAL');
    expect(result.stderr.toString()).not.toContain(env.DATABASE_URL);
    expect(result.stdout.toString()).not.toContain('deploy.complete');
  });
});

test('a local spending variable cannot override the reviewed free-only decision', () => {
  target((dir, env) => {
    const overrides = {
      ...env,
      CLOUDFLARE_CONTAINERS_PAID_APPROVAL: 'true',
      OSTIA_HOSTING_POLICY: 'paid',
    };
    for (const script of ['readiness.mjs', 'deploy.mjs']) {
      const result = Bun.spawnSync([process.execPath, join(scripts, script)], {
        cwd: dir,
        env: overrides,
      });
      expect(result.exitCode).toBe(1);
      expect(result.stderr.toString()).toContain('CLOUDFLARE_CONTAINERS_PAID_APPROVAL');
      expect(existsSync(join(dir, 'provider-invoked'))).toBe(false);
    }
  });
});

test('direct deployment rejects an unsafe target or release before entering the adapter', () => {
  target((dir, env) => {
    for (const args of [
      ['--environment', '../staging'],
      ['--environment', 'other'],
      ['--sha', 'main'],
      ['--sha', 'private-invalid-value\n::notice::unsafe'],
      ['--sha'],
    ]) {
      const result = Bun.spawnSync([process.execPath, join(scripts, 'deploy.mjs'), ...args], {
        cwd: dir,
        env,
      });
      expect(result.exitCode).toBe(2);
      expect(result.stderr.toString()).not.toContain('private-invalid-value');
      expect(existsSync(join(dir, 'provider-invoked'))).toBe(false);
    }
  });
});
