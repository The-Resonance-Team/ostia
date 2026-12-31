#!/usr/bin/env bun
/** Check remote evidence without provider credentials or deployment effects. */
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SOURCE_DIGEST, verifyProductionGuard } from './guard.mjs';
import { tagTarget } from './tag.mjs';

function gh(...args) {
  try {
    return execFileSync('gh', args, { encoding: 'utf8', stdio: 'pipe', timeout: 30_000 });
  } catch {
    throw new Error('GitHub candidate lookup failed; no deployment authorized');
  }
}

function api(path, fields = {}) {
  try {
    return JSON.parse(
      gh(
        'api',
        '--method',
        'GET',
        path,
        ...Object.entries(fields).flatMap(([key, value]) => ['-f', `${key}=${value}`]),
      ),
    );
  } catch {
    throw new Error('GitHub candidate lookup failed; no deployment authorized');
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
  for (const workflow of ['ci.yml', 'security.yml', 'codeql.yml', 'release.yml']) {
    const fields = { head_sha: sha, branch: 'main', per_page: 1 };
    if (workflow !== 'release.yml') fields.event = 'push';
    const run = api(`${base}/workflows/${workflow}/runs`, fields).workflow_runs?.[0];
    const events = workflow === 'release.yml' ? ['workflow_run', 'workflow_dispatch'] : ['push'];
    if (
      run?.head_sha !== sha ||
      run.head_branch !== 'main' ||
      !events.includes(run.event) ||
      run.status !== 'completed' ||
      run.conclusion !== 'success'
    ) {
      throw new Error(
        `Candidate requires a completed successful ${workflow} run on main for the exact commit`,
      );
    }
  }

  let stagingRunId = '';
  if (target.environment === 'production') {
    const approval = api(`repos/${repository}/environments/production`);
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
      const artifacts = api(`${base}/runs/${run.id}/artifacts`, { per_page: 100 }).artifacts;
      if (!Array.isArray(artifacts)) throw new Error('Staging artifact lookup is unreadable');
      if (
        !artifacts.some(
          (artifact) => artifact.name === 'staging-evidence' && artifact.expired === false,
        )
      )
        continue;
      const dir = mkdtempSync(join(tmpdir(), 'ostia-staging-tag-'));
      try {
        gh(
          'run',
          'download',
          String(run.id),
          '--repo',
          repository,
          '--name',
          'staging-evidence',
          '--dir',
          dir,
        );
        let evidence;
        try {
          evidence = JSON.parse(readFileSync(join(dir, 'evidence.json'), 'utf8'));
        } catch {
          continue;
        }
        if (
          evidence?.releaseTag !== run.head_branch ||
          !SOURCE_DIGEST.test(evidence.sourceDigest ?? '')
        )
          continue;
        const problems = verifyProductionGuard({
          environment: 'production',
          eventName: 'push',
          releaseTag: target.tag,
          stagingRunId: String(run.id),
          sha,
          sourceDigest: evidence.sourceDigest,
          evidence,
        });
        if (problems.length === 0) {
          stagingRunId = String(run.id);
          break;
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    if (!stagingRunId)
      throw new Error(
        'No successful matching RC staging evidence for this version and commit; production blocked',
      );
  }
  appendFileSync(process.env.GITHUB_OUTPUT, `staging-run-id=${stagingRunId}\n`);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Candidate verification failed');
  process.exitCode = 1;
}
