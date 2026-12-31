#!/usr/bin/env bun
/**
 * Record what one staging deploy actually did.
 *
 * Production reads this artifact through the guard, so it must state the
 * truth: a skipped deploy or a failed smoke is written as false, never as a
 * pass. The sourceDigest ties the evidence to the release manifest staging
 * verified.
 *
 * Usage:
 *   bun scripts/deploy/record-staging.mjs --sha <commit> --tag <vX.Y.Z-rc.N> --manifest <file> \
 *     --deployed true --smoke-ok true --out .scratch/staging-evidence/evidence.json
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { COMMIT, SOURCE_DIGEST, STAGING_EVIDENCE_SCHEMA_VERSION } from './guard.mjs';
import { tagTarget } from './tag.mjs';

export function buildStagingEvidence({
  sha,
  releaseTag,
  sourceDigest,
  deployed,
  smokeOk,
  recordedAt = new Date().toISOString(),
  runId = '',
  workflow = '',
}) {
  if (!COMMIT.test(sha ?? '')) throw new Error('sha must be a full 40-character commit');
  if (!SOURCE_DIGEST.test(sourceDigest ?? '')) {
    throw new Error('sourceDigest must be sha256:<64 hex>');
  }
  if (tagTarget(releaseTag).environment !== 'staging')
    throw new Error('Staging evidence requires an RC release tag');
  return {
    schemaVersion: STAGING_EVIDENCE_SCHEMA_VERSION,
    environment: 'staging',
    releaseTag,
    sha,
    sourceDigest,
    deployed: deployed === true,
    smoke: { ok: smokeOk === true },
    recordedAt,
    runId,
    workflow,
  };
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const option = (name, fallback) => {
    const index = argv.indexOf(name);
    return index === -1 ? fallback : argv[index + 1];
  };
  try {
    const manifestPath = option('--manifest', undefined);
    const out = option('--out', '.scratch/staging-evidence/evidence.json');
    if (!manifestPath) {
      console.error(
        'Usage: bun scripts/deploy/record-staging.mjs --sha <commit> --manifest <file> --deployed <bool> --smoke-ok <bool> --out <file>',
      );
      process.exit(2);
    }
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const evidence = buildStagingEvidence({
      sha: option('--sha', process.env.RELEASE_SHA),
      releaseTag: option('--tag', process.env.RELEASE_TAG),
      sourceDigest: manifest.sourceDigest,
      deployed: option('--deployed', 'false') === 'true',
      smokeOk: option('--smoke-ok', 'false') === 'true',
      runId: option('--run-id', process.env.GITHUB_RUN_ID ?? ''),
      workflow: option('--workflow', process.env.GITHUB_WORKFLOW ?? ''),
    });
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(evidence, null, 2) + '\n');
    console.log(JSON.stringify({ event: 'staging.evidence', ...evidence }));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
