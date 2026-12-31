import { expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = join(import.meta.dir, 'tag.mjs');

function repository(run) {
  const dir = mkdtempSync(join(tmpdir(), 'ostia-tag-'));
  const remote = join(dir, 'remote.git');
  const root = join(dir, 'checkout');
  mkdirSync(root);
  const env = {
    PATH: process.env.PATH,
    HOME: dir,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
  };
  const git = (...args) =>
    execFileSync('git', args, { cwd: root, env, encoding: 'utf8', stdio: 'pipe' }).trim();
  execFileSync('git', ['init', '--bare', remote], { env, stdio: 'pipe' });
  git('init', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  git('commit', '--allow-empty', '-m', 'candidate');
  git('remote', 'add', 'origin', remote);
  git('push', '-u', 'origin', 'main');
  const sha = git('rev-parse', 'HEAD');
  const tag = (name, annotated = false) => {
    git('tag', ...(annotated ? ['-a', '-m', 'candidate'] : []), name);
    git('push', 'origin', `refs/tags/${name}`);
  };
  const invoke = (name, options = {}) => {
    const output = join(dir, 'output');
    writeFileSync(output, '');
    const eventPath = join(dir, 'event.json');
    const ref = options.ref ?? `refs/tags/${name}`;
    let after = sha;
    try {
      after = git('rev-parse', '--verify', ref);
    } catch {
      /* invalid refs are tested below */
    }
    writeFileSync(
      eventPath,
      JSON.stringify({
        ref,
        after,
        created: true,
        deleted: false,
        forced: false,
        ...options.event,
      }),
    );
    const result = Bun.spawnSync([process.execPath, script], {
      cwd: root,
      env: {
        ...env,
        GITHUB_REF: ref,
        GITHUB_SHA: options.sha ?? sha,
        GITHUB_EVENT_NAME: options.eventName ?? 'push',
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_OUTPUT: output,
        ...(options.refSha === undefined ? {} : { RELEASE_REF_SHA: options.refSha }),
      },
    });
    return {
      exit: result.exitCode,
      output: readFileSync(output, 'utf8'),
      error: result.stderr.toString(),
    };
  };
  try {
    run({ git, tag, invoke, sha });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('new RC and stable tags route the exact main commit to staging and production', () => {
  repository(({ git, tag, invoke, sha }) => {
    tag('v1.2.3-rc.1');
    tag('v1.2.3', true);
    expect(invoke('v1.2.3-rc.1')).toMatchObject({
      exit: 0,
      output: `environment=staging\nsha=${sha}\ntag=v1.2.3-rc.1\nref-sha=${sha}\n`,
    });
    expect(invoke('v1.2.3')).toMatchObject({
      exit: 0,
      output: `environment=production\nsha=${sha}\ntag=v1.2.3\nref-sha=${git('rev-parse', 'refs/tags/v1.2.3')}\n`,
    });
  });
});

test('branches, malformed versions and non-push events cannot request deployment', () => {
  repository(({ invoke }) => {
    for (const name of [
      'v1',
      'v01.2.3',
      'v1.2.3-rc.0',
      'v1.2.3-beta.1',
      'v1.2.3+meta',
      'v1.2.3\nsha=unsafe',
    ]) {
      const result = invoke(name);
      expect(result.exit).toBe(1);
      expect(result.output).toBe('');
      expect(result.error).not.toContain('sha=unsafe');
    }
    expect(invoke('v1.2.3', { ref: 'refs/heads/v1.2.3' }).exit).toBe(1);
    expect(invoke('v1.2.3', { eventName: 'workflow_dispatch' }).exit).toBe(1);
  });
});

test('deleted, replaced, unmerged and mismatched tags fail closed', () => {
  repository(({ git, tag, invoke }) => {
    tag('v1.2.3-rc.1');
    for (const event of [{ deleted: true }, { created: false }, { forced: true }]) {
      expect(invoke('v1.2.3-rc.1', { event }).exit).toBe(1);
    }
    expect(invoke('v1.2.3-rc.1', { sha: 'a'.repeat(40) }).exit).toBe(1);
    git('checkout', '-b', 'unmerged');
    git('commit', '--allow-empty', '-m', 'not main');
    const sha = git('rev-parse', 'HEAD');
    tag('v1.2.4-rc.1');
    expect(invoke('v1.2.4-rc.1', { sha }).exit).toBe(1);
  });
});

test('a stale approval cannot replay a removed or moved remote tag', () => {
  repository(({ git, tag, invoke, sha }) => {
    tag('v1.2.3-rc.1');
    expect(invoke('v1.2.3-rc.1').exit).toBe(0);
    git('push', 'origin', ':refs/tags/v1.2.3-rc.1');
    expect(invoke('v1.2.3-rc.1').exit).toBe(1);
    git('push', 'origin', 'refs/tags/v1.2.3-rc.1');
    git('commit', '--allow-empty', '-m', 'next main commit');
    const next = git('rev-parse', 'HEAD');
    git('push', 'origin', 'main');
    git('push', '--force', 'origin', `${next}:refs/tags/v1.2.3-rc.1`);
    git('checkout', '--detach', sha);
    expect(invoke('v1.2.3-rc.1').exit).toBe(1);
  });
});

test('the push payload must identify this commit or its annotated tag object', () => {
  repository(({ tag, invoke, sha }) => {
    tag('v1.2.3-rc.1', true);
    expect(invoke('v1.2.3-rc.1').exit).toBe(0);
    expect(invoke('v1.2.3-rc.1', { event: { after: sha } }).exit).toBe(0);
    for (const after of [undefined, '', 'f'.repeat(40)]) {
      const result = invoke('v1.2.3-rc.1', { event: { after } });
      expect(result.exit).toBe(1);
      expect(result.output).toBe('');
    }
    expect(invoke('v1.2.3-rc.1', { event: { ref: 'refs/tags/v1.2.4-rc.1' } }).exit).toBe(1);
  });
});

test('an annotated remote tag replacement is rejected even when its commit did not change', () => {
  repository(({ git, tag, invoke }) => {
    tag('v1.2.3-rc.1', true);
    const original = git('rev-parse', 'refs/tags/v1.2.3-rc.1');
    git('tag', '--force', '-a', 'v1.2.3-rc.1', '-m', 'replacement');
    git('push', '--force', 'origin', 'refs/tags/v1.2.3-rc.1');
    git('update-ref', 'refs/tags/v1.2.3-rc.1', original);
    expect(invoke('v1.2.3-rc.1').exit).toBe(1);
  });
});

test('approval revalidation retains the original ref identity across a fresh checkout', () => {
  repository(({ git, tag, invoke, sha }) => {
    tag('v1.2.3-rc.1');
    expect(invoke('v1.2.3-rc.1', { refSha: sha }).exit).toBe(0);
    git('tag', '--force', '-a', 'v1.2.3-rc.1', '-m', 'replacement on same commit');
    git('push', '--force', 'origin', 'refs/tags/v1.2.3-rc.1');
    const result = invoke('v1.2.3-rc.1', { refSha: sha, event: { after: sha } });
    expect(result.exit).toBe(1);
    expect(result.output).toBe('');
  });
});
