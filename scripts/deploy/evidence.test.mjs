import { expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const sha = 'a'.repeat(40);
const digest = 'sha256:' + 'b'.repeat(64);

function fixture(run) {
  const dir = mkdtempSync(join(tmpdir(), 'ostia-tag-evidence-'));
  const manifest = join(dir, 'manifest.json');
  const evidence = join(dir, 'evidence.json');
  writeFileSync(manifest, JSON.stringify({ sha, sourceDigest: digest }));
  const invoke = (script, args, env = {}) =>
    Bun.spawnSync([process.execPath, join(import.meta.dir, script), ...args], { cwd: dir, env });
  const record = (args = [], tag = 'v1.2.3-rc.1') =>
    invoke('record-staging.mjs', [
      '--sha',
      sha,
      '--tag',
      tag,
      '--manifest',
      manifest,
      '--run-id',
      '42',
      '--workflow',
      'deploy',
      '--out',
      evidence,
      ...args,
    ]);
  const promote = (env = {}) =>
    invoke(
      'guard.mjs',
      [
        '--environment',
        'production',
        '--sha',
        sha,
        '--manifest',
        manifest,
        '--staging-evidence',
        evidence,
      ],
      { RELEASE_TAG: 'v1.2.3', GITHUB_EVENT_NAME: 'push', STAGING_RUN_ID: '42', ...env },
    );
  try {
    run({ record, promote, manifest, evidence });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the recorder and production CLI promote only the same tagged candidate and source digest', () => {
  fixture(({ record, promote, manifest, evidence }) => {
    expect(record(['--deployed', 'true', '--smoke-ok', 'true']).exitCode).toBe(0);
    const saved = JSON.parse(readFileSync(evidence, 'utf8'));
    expect(saved.releaseTag).toBe('v1.2.3-rc.1');
    expect(saved.sha).toBe(sha);
    expect(promote().exitCode).toBe(0);
    writeFileSync(manifest, JSON.stringify({ sha, sourceDigest: 'sha256:' + 'c'.repeat(64) }));
    const mismatch = promote();
    expect(mismatch.exitCode).toBe(1);
    expect(mismatch.stderr.toString()).toContain('does not match the candidate');
    expect(mismatch.stdout.toString()).not.toContain('deploy.guard.ok');
  });
});

test('recorded pending or failed smoke cannot become promotion evidence', () => {
  fixture(({ record, promote }) => {
    for (const args of [[], ['--deployed', 'true', '--smoke-ok', 'false']]) {
      expect(record(args).exitCode).toBe(0);
      expect(promote().exitCode).toBe(1);
    }
  });
});

test('the promotion CLI refuses missing evidence and wrong tag, event or selected run', () => {
  fixture(({ record, promote }) => {
    expect(promote().exitCode).toBe(1);
    expect(record(['--deployed', 'true', '--smoke-ok', 'true']).exitCode).toBe(0);
    for (const env of [
      { RELEASE_TAG: 'v1.2.4' },
      { RELEASE_TAG: 'v1.2.3-rc.1' },
      { GITHUB_EVENT_NAME: 'workflow_dispatch' },
      { STAGING_RUN_ID: '99' },
      { STAGING_RUN_ID: '' },
    ]) {
      expect(promote(env).exitCode).toBe(1);
    }
  });
});

test('the recorder cannot issue tag evidence without an RC tag', () => {
  fixture(({ record, evidence }) => {
    for (const tag of ['v1.2.3', 'fixture-private-invalid-tag']) {
      const result = record(['--deployed', 'true', '--smoke-ok', 'true'], tag);
      expect(result.exitCode).not.toBe(0);
      expect(result.stderr.toString()).not.toContain('fixture-private-invalid-tag');
      expect(existsSync(evidence)).toBe(false);
    }
  });
});
