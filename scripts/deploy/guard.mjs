#!/usr/bin/env bun
/**
 * Production deploy guard.
 *
 * Production promotes only a candidate that staging already deployed and
 * smoked: the staging evidence artifact must name the same commit and the same
 * sourceDigest, report a real deploy and a passing smoke, and be recent. The
 * stable tag must match the RC version. The workflow still runs production
 * behind its approval environment; tags do not waive approval or cost policy.
 *
 * Usage:
 *   bun scripts/deploy/guard.mjs --environment production --sha <commit> \
 *     --tag <vX.Y.Z> --staging-run-id <run> --event push \
 *     --staging-evidence .scratch/staging-evidence/evidence.json \
 *     --manifest .scratch/release/manifest.json
 */
import { existsSync, readFileSync } from 'node:fs';
import { tagTarget } from './tag.mjs';

export const STAGING_EVIDENCE_SCHEMA_VERSION = 2;
export const DEFAULT_MAX_AGE_HOURS = 168;
export const SOURCE_DIGEST = /^sha256:[0-9a-f]{64}$/u;
export const COMMIT = /^[0-9a-f]{40}$/u;

export function verifyStagingEvidence({
  evidence,
  sha,
  sourceDigest,
  now = Date.now(),
  maxAgeHours = DEFAULT_MAX_AGE_HOURS,
}) {
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) {
    return ['staging evidence is missing or unreadable'];
  }
  const problems = [];
  if (evidence.schemaVersion !== STAGING_EVIDENCE_SCHEMA_VERSION) {
    problems.push('staging evidence has an unsupported schema version');
  }
  if (evidence.environment !== 'staging') {
    problems.push('staging evidence is for ' + String(evidence.environment) + ', not staging');
  }
  if (evidence.sha !== sha) {
    problems.push('staging evidence is for ' + String(evidence.sha) + ', not ' + sha);
  }
  if (evidence.deployed !== true) {
    problems.push('staging did not deploy this candidate');
  }
  if (evidence.smoke?.ok !== true) {
    problems.push('staging smoke did not pass');
  }
  if (!sourceDigest) {
    problems.push('production candidate has no source digest');
  } else if (evidence.sourceDigest !== sourceDigest) {
    problems.push(
      'staging evidence source digest ' +
        String(evidence.sourceDigest) +
        ' does not match the candidate ' +
        sourceDigest,
    );
  }
  const recordedAt = Date.parse(evidence.recordedAt ?? '');
  if (!Number.isFinite(recordedAt)) {
    problems.push('staging evidence has no valid recordedAt');
  } else if (now - recordedAt > maxAgeHours * 3_600_000) {
    problems.push('staging evidence is older than ' + maxAgeHours + ' hours');
  } else if (recordedAt - now > 300_000) {
    problems.push('staging evidence is timestamped in the future');
  }
  return problems;
}

export function verifyProductionGuard({
  environment,
  eventName,
  releaseTag,
  stagingRunId,
  evidence,
  sha,
  sourceDigest,
  now = Date.now(),
  maxAgeHours = DEFAULT_MAX_AGE_HOURS,
}) {
  const problems = [];
  if (!COMMIT.test(sha ?? '')) {
    problems.push('release SHA must be a full 40-character commit');
  }
  if (environment !== 'production') {
    problems.push('the production guard only applies to production, got ' + String(environment));
  }
  let target;
  try {
    target = tagTarget(releaseTag);
  } catch {
    /* reported below without supplied values */
  }
  if (eventName !== 'push' || target?.environment !== 'production') {
    problems.push('production deploys require a stable release tag push and environment approval');
  }
  let staging;
  try {
    staging = tagTarget(evidence?.releaseTag);
  } catch {
    /* reported below */
  }
  if (!target || staging?.environment !== 'staging' || staging.version !== target.version) {
    problems.push('staging evidence must name a matching RC release tag');
  }
  if (
    !/^[1-9][0-9]*$/u.test(stagingRunId ?? '') ||
    evidence?.runId !== stagingRunId ||
    evidence?.workflow !== 'deploy'
  ) {
    problems.push('staging evidence must belong to the selected deploy run');
  }
  problems.push(...verifyStagingEvidence({ evidence, sha, sourceDigest, now, maxAgeHours }));
  return problems;
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const option = (name, fallback) => {
    const index = argv.indexOf(name);
    return index === -1 ? fallback : argv[index + 1];
  };
  try {
    const environment = option('--environment', process.env.OSTIA_ENVIRONMENT);
    const sha = option('--sha', process.env.RELEASE_SHA);
    const eventName = option('--event', process.env.GITHUB_EVENT_NAME ?? '');
    const releaseTag = option('--tag', process.env.RELEASE_TAG);
    const stagingRunId = option('--staging-run-id', process.env.STAGING_RUN_ID);
    const evidencePath = option('--staging-evidence', undefined);
    const manifestPath = option('--manifest', undefined);
    const maxAgeHours = Number(option('--max-age-hours', DEFAULT_MAX_AGE_HOURS));
    if (!environment || !sha || !evidencePath || !manifestPath) {
      console.error(
        'Usage: bun scripts/deploy/guard.mjs --environment <env> --sha <commit> --staging-evidence <file> --manifest <file>',
      );
      process.exit(2);
    }
    const evidence = existsSync(evidencePath)
      ? JSON.parse(readFileSync(evidencePath, 'utf8'))
      : undefined;
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const problems = verifyProductionGuard({
      environment,
      eventName,
      releaseTag,
      stagingRunId,
      evidence,
      sha,
      sourceDigest: manifest.sourceDigest,
      maxAgeHours,
    });
    if (problems.length > 0) {
      console.error(JSON.stringify({ event: 'deploy.guard.blocked', environment, sha, problems }));
      process.exit(1);
    }
    console.log(
      JSON.stringify({
        event: 'deploy.guard.ok',
        environment,
        sha,
        sourceDigest: manifest.sourceDigest,
      }),
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
