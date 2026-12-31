import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProvenance } from '../release/provenance.mjs';
import { sha256 } from '../release/source.mjs';

export const sha = 'a'.repeat(40);
const repo = 'The-Resonance-Team/ostia';
const script = join(import.meta.dir, 'candidate.mjs');

export function releaseArtifact(commit = sha, runId = '20') {
  const manifest = JSON.stringify({
    schemaVersion: 1,
    product: 'ostia',
    repository: repo,
    sha: commit,
    sourceDigest: 'sha256:' + 'b'.repeat(64),
  });
  return {
    manifest,
    provenance: createProvenance({
      manifestSha256: sha256(manifest),
      repository: repo,
      ref: 'refs/heads/main',
      sha: commit,
      workflow: 'release',
      runId,
    }),
  };
}

export function fixture(run) {
  const dir = mkdtempSync(join(tmpdir(), 'ostia-tag-checks-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const responses = {};
  const workflowRun = {
    id: 20,
    run_attempt: 1,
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
  responses['runs/20/artifacts'] = {
    artifacts: [{ name: 'release-candidate-20', expired: false }],
  };
  responses.releaseArtifacts = { 20: releaseArtifact() };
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
        "  if (args[args.indexOf('--name') + 1] === 'staging-evidence') {",
        "    fs.writeFileSync(path.join(dir, 'evidence.json'), JSON.stringify(responses.evidence));",
        '  } else {',
        '    const artifact = responses.releaseArtifacts[args[2]]; if (!artifact) process.exit(1);',
        "    fs.writeFileSync(path.join(dir, 'manifest.json'), artifact.manifest);",
        "    fs.writeFileSync(path.join(dir, 'provenance.intoto.json'), JSON.stringify(artifact.provenance));",
        '  }',
        '} else { process.exit(2); }',
      ].join('\n'),
    { mode: 0o755 },
  );
  writeFileSync(
    join(bin, 'curl'),
    `#!${process.execPath}\n` +
      [
        "const fs = require('node:fs');",
        `const responses = JSON.parse(fs.readFileSync(${JSON.stringify(join(dir, 'responses.json'))}, 'utf8'));`,
        'const args = process.argv.slice(2);',
        `fs.appendFileSync(${JSON.stringify(join(dir, 'gh.log'))}, JSON.stringify(args) + ' public-read\\n');`,
        "if (process.env.GH_TOKEN || process.env.GITHUB_TOKEN || args[0] !== '--disable' || args.some((arg) => /authorization|bearer/iu.test(arg))) process.exit(2);",
        "if (responses.publicFailure) { console.error('fixture-private-response'); process.exit(22); }",
        "console.log(JSON.stringify(responses['production-environment']));",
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
