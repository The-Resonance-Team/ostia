import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const sha = 'a'.repeat(40);
const repo = 'The-Resonance-Team/ostia';
const script = join(import.meta.dir, 'candidate.mjs');

function fixture(run) {
  const dir = mkdtempSync(join(tmpdir(), 'ostia-tag-checks-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const responses = {};
  const workflowRun = {
    id: 20,
    head_sha: sha,
    head_branch: 'main',
    event: 'push',
    status: 'completed',
    conclusion: 'success',
  };
  for (const name of ['ci.yml', 'security.yml', 'codeql.yml', 'release.yml']) {
    responses[`workflows/${name}`] = {
      workflow_runs: [{ ...workflowRun, event: name === 'release.yml' ? 'workflow_run' : 'push' }],
    };
  }
  responses['workflows/deploy.yml'] = {
    workflow_runs: [{ ...workflowRun, id: 42, head_branch: 'v1.2.3-rc.1' }],
  };
  responses['runs/42/artifacts'] = { artifacts: [{ name: 'staging-evidence', expired: false }] };
  responses['production-environment'] = {
    name: 'production',
    protection_rules: [
      { type: 'required_reviewers', reviewers: [{ type: 'User', reviewer: { id: 1 } }] },
    ],
  };
  responses.evidence = {
    schemaVersion: 2,
    environment: 'staging',
    releaseTag: 'v1.2.3-rc.1',
    sha,
    sourceDigest: 'sha256:' + 'b'.repeat(64),
    deployed: true,
    smoke: { ok: true },
    recordedAt: new Date().toISOString(),
    runId: '42',
    workflow: 'deploy',
  };
  writeFileSync(
    join(bin, 'gh'),
    `#!${process.execPath}\n` +
      [
        "const fs = require('node:fs');",
        "const path = require('node:path');",
        "const responses = JSON.parse(fs.readFileSync(process.env.FAKE_RESPONSES, 'utf8'));",
        'const args = process.argv.slice(2);',
        "fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(args) + '\\n');",
        "if (responses.fail) { console.error('fixture-private-token'); process.exit(1); }",
        "if (args[0] === 'api') {",
        "  const endpoint = args.find((arg) => arg.startsWith('repos/'));",
        "  const key = endpoint.endsWith('/environments/production') ? 'production-environment' : endpoint.split('/actions/')[1].replace(/\\/runs$/, (match, offset, full) => full.startsWith('workflows/') ? '' : match);",
        '  console.log(JSON.stringify(responses[key]));',
        "} else if (args[0] === 'run' && args[1] === 'download') {",
        "  const dir = args[args.indexOf('--dir') + 1]; fs.mkdirSync(dir, { recursive: true });",
        "  fs.writeFileSync(path.join(dir, 'evidence.json'), JSON.stringify(responses.evidence));",
        '} else { process.exit(2); }',
      ].join('\n'),
    { mode: 0o755 },
  );
  const invoke = (tag = 'v1.2.3-rc.1') => {
    const output = join(dir, 'output');
    const data = join(dir, 'responses.json');
    const log = join(dir, 'gh.log');
    writeFileSync(data, JSON.stringify(responses));
    writeFileSync(output, '');
    writeFileSync(log, '');
    const result = Bun.spawnSync([process.execPath, script], {
      cwd: dir,
      env: {
        PATH: bin,
        GH_TOKEN: 'fixture-only',
        GITHUB_REPOSITORY: repo,
        RELEASE_SHA: sha,
        RELEASE_TAG: tag,
        GITHUB_OUTPUT: output,
        FAKE_RESPONSES: data,
        FAKE_LOG: log,
      },
    });
    return {
      exit: result.exitCode,
      output: readFileSync(output, 'utf8'),
      error: result.stderr.toString(),
      calls: readFileSync(log, 'utf8'),
    };
  };
  try {
    run({ responses, invoke });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('RC eligibility requires successful main checks and a release for the exact SHA', () => {
  fixture(({ invoke }) => {
    const result = invoke();
    expect(result.exit).toBe(0);
    expect(result.output).toBe('staging-run-id=\n');
    expect(result.calls).toContain(`head_sha=${sha}`);
    expect(result.calls).toContain('branch=main');
    expect(result.calls).not.toContain('download');
  });
});

test('failed, pending, absent or wrong-commit checks cannot authorize a tag', () => {
  for (const name of ['ci.yml', 'security.yml', 'codeql.yml', 'release.yml']) {
    for (const bad of [
      null,
      { conclusion: 'failure' },
      { status: 'in_progress', conclusion: null },
      { head_sha: 'c'.repeat(40) },
      { head_branch: 'feature' },
      { event: 'pull_request' },
    ]) {
      fixture(({ responses, invoke }) => {
        const runs = responses[`workflows/${name}`].workflow_runs;
        responses[`workflows/${name}`].workflow_runs = bad ? [{ ...runs[0], ...bad }] : [];
        const result = invoke();
        expect(result.exit).toBe(1);
        expect(result.output).toBe('');
        expect(result.error).toContain(name);
        expect(result.calls).not.toContain('download');
      });
    }
  }
});

test('stable eligibility selects verified matching RC evidence rather than any green run', () => {
  fixture(({ invoke }) => {
    const result = invoke('v1.2.3');
    expect(result.exit).toBe(0);
    expect(result.output).toBe('staging-run-id=42\n');
    expect(result.calls).toContain('download');
  });
});

test('failed smoke, absent artifacts and evidence from another tag or run block production', () => {
  for (const bad of [
    { deployed: false },
    { smoke: { ok: false } },
    { releaseTag: 'v1.2.4-rc.1' },
    { sha: 'c'.repeat(40) },
    { runId: '99' },
    { workflow: 'other' },
    { recordedAt: '2020-01-01T00:00:00Z' },
    { schemaVersion: 1 },
    { sourceDigest: 'malformed' },
    { environment: 'production' },
  ]) {
    fixture(({ responses, invoke }) => {
      Object.assign(responses.evidence, bad);
      expect(invoke('v1.2.3').exit).toBe(1);
    });
  }
  fixture(({ responses, invoke }) => {
    responses['runs/42/artifacts'].artifacts[0].expired = true;
    expect(invoke('v1.2.3').exit).toBe(1);
  });
});

test('a green run from another tag, commit, event or incomplete attempt cannot authorize production', () => {
  for (const bad of [
    { head_branch: 'main' },
    { head_branch: 'v1.2.3' },
    { head_branch: 'v1.2.4-rc.1' },
    { head_sha: 'c'.repeat(40) },
    { event: 'workflow_dispatch' },
    { status: 'in_progress' },
    { conclusion: 'failure' },
  ]) {
    fixture(({ responses, invoke }) => {
      Object.assign(responses['workflows/deploy.yml'].workflow_runs[0], bad);
      const result = invoke('v1.2.3');
      expect(result.exit).toBe(1);
      expect(result.output).toBe('');
      expect(result.calls).not.toContain('download');
    });
  }
});

test('GitHub lookup failure is closed and never echoes CLI secret output', () => {
  fixture(({ responses, invoke }) => {
    responses.fail = true;
    const result = invoke();
    expect(result.exit).toBe(1);
    expect(result.output).toBe('');
    expect(result.error).not.toContain('fixture-private-token');
  });
});

test('stable tags cannot auto-create an unprotected production environment', () => {
  for (const approval of [
    undefined,
    {},
    { name: 'production', protection_rules: [] },
    {
      name: 'production',
      protection_rules: [{ type: 'required_reviewers', reviewers: [] }],
    },
  ]) {
    fixture(({ responses, invoke }) => {
      responses['production-environment'] = approval;
      const result = invoke('v1.2.3');
      expect(result.exit).toBe(1);
      expect(result.output).toBe('');
      expect(result.calls).not.toContain('download');
    });
  }
});
