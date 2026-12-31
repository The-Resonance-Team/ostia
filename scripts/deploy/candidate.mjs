#!/usr/bin/env bun
/** Check remote evidence without provider credentials or deployment effects. */
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProvenance } from '../release/provenance.mjs';
import { canonicalJson, sha256 } from '../release/source.mjs';
import { SOURCE_DIGEST, verifyProductionGuard } from './guard.mjs';
import { tagTarget } from './tag.mjs';

function gh(...args) {
  return ghWithToken(undefined, args);
}

function ghWithToken(token, args) {
  try {
    return execFileSync('gh', args, {
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 30_000,
      env: token ? { ...process.env, GH_TOKEN: token, GITHUB_TOKEN: token } : process.env,
    });
  } catch {
    throw new Error('GitHub candidate lookup failed; no deployment authorized');
  }
}

function api(path, fields = {}, token) {
  try {
    return JSON.parse(
      ghWithToken(token, [
        'api',
        '--method',
        'GET',
        path,
        ...Object.entries(fields).flatMap(([key, value]) => ['-f', `${key}=${value}`]),
      ]),
    );
  } catch {
    throw new Error('GitHub candidate lookup failed; no deployment authorized');
  }
}

function readArtifact(repository, runId, name, files) {
  const artifacts = api(`repos/${repository}/actions/runs/${runId}/artifacts`, {
    per_page: 100,
  }).artifacts;
  if (!Array.isArray(artifacts)) throw new Error('Candidate artifact lookup is unreadable');
  if (!artifacts.some((artifact) => artifact.name === name && artifact.expired === false)) return;
  const dir = mkdtempSync(join(tmpdir(), 'ostia-tag-artifact-'));
  try {
    gh('run', 'download', String(runId), '--repo', repository, '--name', name, '--dir', dir);
    try {
      return Object.fromEntries(files.map((path) => [path, readFileSync(join(dir, path), 'utf8')]));
    } catch {
      return;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

try {
  const repository = process.env.GITHUB_REPOSITORY;
  const sha = process.env.RELEASE_SHA;
  const target = tagTarget(process.env.RELEASE_TAG);
  if (repository !== 'The-Resonance-Team/ostia' || !/^[a-f0-9]{40}$/u.test(sha ?? '')) {
    throw new Error('Candidate must name the canonical repository and a full commit SHA');
  }
  const base = `repos/${repository}/actions`;
  for (const workflow of ['ci.yml', 'security.yml', 'codeql.yml']) {
    const run = api(`${base}/workflows/${workflow}/runs`, {
      head_sha: sha,
      branch: 'main',
      event: 'push',
      per_page: 1,
    }).workflow_runs?.[0];
    if (
      run?.head_sha !== sha ||
      run.head_branch !== 'main' ||
      run.event !== 'push' ||
      run.status !== 'completed' ||
      run.conclusion !== 'success'
    ) {
      throw new Error(
        `Candidate requires a completed successful ${workflow} run on main for the exact commit`,
      );
    }
  }

  // workflow_run metadata names the default-branch tip, not necessarily the
  // upstream commit release.yml checked out. Only its artifact proves that SHA.
  const releases = api(`${base}/workflows/release.yml/runs`, {
    branch: 'main',
    status: 'success',
    per_page: 100,
  }).workflow_runs;
  if (!Array.isArray(releases)) throw new Error('Release run lookup is unreadable');
  let releaseRunId = '';
  let releaseDigest;
  for (const run of releases) {
    if (
      run.head_branch !== 'main' ||
      !['workflow_run', 'workflow_dispatch'].includes(run.event) ||
      run.status !== 'completed' ||
      run.conclusion !== 'success' ||
      !/^[1-9][0-9]*$/u.test(String(run.id))
    )
      continue;
    const files = readArtifact(repository, run.id, `release-candidate-${run.id}`, [
      'manifest.json',
      'provenance.intoto.json',
    ]);
    if (!files) continue;
    let manifest, proof;
    try {
      manifest = JSON.parse(files['manifest.json']);
      proof = JSON.parse(files['provenance.intoto.json']);
    } catch {
      continue;
    }
    const expectedProof = createProvenance({
      manifestSha256: sha256(files['manifest.json']),
      repository,
      ref: 'refs/heads/main',
      sha,
      workflow: 'release',
      runId: String(run.id),
      runAttempt: String(run.run_attempt),
    });
    if (
      manifest?.schemaVersion !== 1 ||
      manifest.product !== 'ostia' ||
      manifest.repository !== repository ||
      manifest.sha !== sha ||
      !SOURCE_DIGEST.test(manifest.sourceDigest ?? '') ||
      canonicalJson(proof) !== canonicalJson(expectedProof)
    )
      continue;
    releaseRunId = String(run.id);
    releaseDigest = manifest.sourceDigest;
    break;
  }
  if (!releaseRunId)
    throw new Error(
      'No successful main release.yml artifact proves this exact commit; no deployment authorized',
    );

  let stagingRunId = '';
  if (target.environment === 'production') {
    // The workflow token (contents:read + actions:read) cannot read the
    // Environments API; no grantable workflow permission covers it. Require
    // the dedicated read-only credential wired in by the maintainer.
    const environmentToken = process.env.CANDIDATE_ENVIRONMENT_TOKEN;
    if (!environmentToken) {
      throw new Error(
        'Production reviewer check requires CANDIDATE_ENVIRONMENT_TOKEN with Environments read access; no deployment authorized',
      );
    }
    let approval;
    try {
      approval = api(`repos/${repository}/environments/production`, {}, environmentToken);
    } catch {
      throw new Error(
        'Production environment reviewer lookup failed with CANDIDATE_ENVIRONMENT_TOKEN; no deployment authorized',
      );
    }
    const reviewers = Array.isArray(approval?.protection_rules)
      ? approval.protection_rules.find((rule) => rule.type === 'required_reviewers')?.reviewers
      : undefined;
    if (
      approval?.name !== 'production' ||
      !Array.isArray(reviewers) ||
      !reviewers.some(
        (entry) =>
          ['User', 'Team'].includes(entry?.type) &&
          Number.isSafeInteger(entry.reviewer?.id) &&
          entry.reviewer.id > 0,
      )
    ) {
      throw new Error(
        'Production environment must already exist with required reviewers; no deployment authorized',
      );
    }
    const runs = api(`${base}/workflows/deploy.yml/runs`, {
      head_sha: sha,
      event: 'push',
      status: 'success',
      per_page: 100,
    }).workflow_runs;
    if (!Array.isArray(runs)) throw new Error('Staging run lookup is unreadable');
    for (const run of runs) {
      let staging;
      try {
        staging = tagTarget(run.head_branch);
      } catch {
        continue;
      }
      if (
        run.head_sha !== sha ||
        run.event !== 'push' ||
        run.conclusion !== 'success' ||
        run.status !== 'completed' ||
        staging.environment !== 'staging' ||
        staging.version !== target.version ||
        !/^[1-9][0-9]*$/u.test(String(run.id))
      )
        continue;
      const files = readArtifact(repository, run.id, 'staging-evidence', ['evidence.json']);
      if (!files) continue;
      let evidence;
      try {
        evidence = JSON.parse(files['evidence.json']);
      } catch {
        continue;
      }
      if (evidence?.releaseTag !== run.head_branch) continue;
      const problems = verifyProductionGuard({
        environment: 'production',
        eventName: 'push',
        releaseTag: target.tag,
        stagingRunId: String(run.id),
        sha,
        sourceDigest: releaseDigest,
        evidence,
      });
      if (problems.length === 0) {
        stagingRunId = String(run.id);
        break;
      }
    }
    if (!stagingRunId)
      throw new Error(
        'No successful matching RC staging evidence for this version and commit; production blocked',
      );
  }
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    `release-run-id=${releaseRunId}\nstaging-run-id=${stagingRunId}\n`,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Candidate verification failed');
  process.exitCode = 1;
}
