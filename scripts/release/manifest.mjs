#!/usr/bin/env bun
/**
 * Build the release manifest, SBOM and provenance for one commit.
 *
 * The manifest is the identity of a release candidate: commit, toolchain,
 * lockfile digest, contract checksum, access-flows policy revision and
 * checksum, schema versions, SBOM digest and a sourceDigest over all of them.
 * Staging records the sourceDigest it verified; production refuses a candidate
 * whose sourceDigest differs.
 *
 * Usage:
 *   bun scripts/release/manifest.mjs --out .scratch/release
 *   bun scripts/release/manifest.mjs --check .scratch/release/manifest.json
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createProvenance } from './provenance.mjs';
import { createSbom } from './sbom.mjs';
import {
  canonicalJson,
  CONTRACTS_DIR,
  hashFiles,
  installedLicense,
  readAccessPolicy,
  readLockfilePackages,
  readSchemaVersions,
  readToolchain,
  sha256,
} from './source.mjs';

export const MANIFEST_SCHEMA_VERSION = 1;

/** Build every release document for one commit. Pure for a given tree. */
export function buildRelease({
  root = '.',
  sha,
  repository = '',
  ref = '',
  workflow = '',
  runId = '',
  runAttempt = '1',
}) {
  if (!/^[0-9a-f]{40}$/u.test(sha)) throw new Error('sha must be a full 40-character git commit');
  const toolchain = readToolchain(root);
  const contracts = hashFiles(root, CONTRACTS_DIR);
  const policy = readAccessPolicy(root);
  const schemas = readSchemaVersions(root);
  const packages = readLockfilePackages(root);
  const sbom = createSbom({
    version: sha,
    packages,
    licenseOf: (name) => installedLicense(root, name),
  });
  const sbomSource = JSON.stringify(sbom, null, 2) + '\n';
  const lockfileSource = readFileSync(join(root, 'bun.lock'));

  const facts = {
    sha,
    lockfileSha256: 'sha256:' + sha256(lockfileSource),
    contractChecksum: 'sha256:' + contracts.sha256,
    policy,
    schemas,
    sbomSha256: 'sha256:' + sha256(sbomSource),
  };
  const manifest = {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    product: 'ostia',
    sha,
    repository,
    toolchain,
    lockfileSha256: facts.lockfileSha256,
    contractChecksum: facts.contractChecksum,
    contractFiles: contracts.files,
    policy: { revision: policy.revision, checksum: 'sha256:' + policy.checksum },
    schemas,
    sbom: {
      format: 'CycloneDX',
      specVersion: '1.5',
      file: 'sbom.cdx.json',
      sha256: facts.sbomSha256,
      components: packages.length,
    },
    sourceDigest: 'sha256:' + sha256(canonicalJson(facts)),
  };
  const manifestSource = JSON.stringify(manifest, null, 2) + '\n';
  const provenance = createProvenance({
    manifestSha256: sha256(manifestSource),
    repository,
    ref,
    sha,
    workflow,
    runId,
    runAttempt,
  });
  return {
    manifest,
    manifestSource,
    sbom,
    sbomSource,
    provenance,
    provenanceSource: JSON.stringify(provenance, null, 2) + '\n',
  };
}

function option(argv, name, fallback) {
  const index = argv.indexOf(name);
  return index === -1 ? fallback : argv[index + 1];
}

function headSha() {
  return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
}

if (import.meta.main) {
  try {
    const argv = process.argv.slice(2);
    const root = option(argv, '--root', '.');
    const out = option(argv, '--out', '.scratch/release');
    const sha = option(argv, '--sha', process.env.GITHUB_SHA ?? headSha());
    const repository = option(argv, '--repository', process.env.GITHUB_REPOSITORY ?? '');
    const ref = option(argv, '--ref', process.env.GITHUB_REF ?? '');
    const workflow = option(argv, '--workflow', process.env.GITHUB_WORKFLOW ?? '');
    const runId = option(argv, '--run-id', process.env.GITHUB_RUN_ID ?? '');
    const runAttempt = option(argv, '--run-attempt', process.env.GITHUB_RUN_ATTEMPT ?? '1');
    const head = headSha();
    if (sha !== head) {
      console.error('Release SHA ' + sha + ' does not match the checked-out commit ' + head);
      process.exit(1);
    }
    const dirty = execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], {
      encoding: 'utf8',
    }).trim();
    if (dirty) {
      console.error('Release manifest requires a clean checkout:\n' + dirty);
      process.exit(1);
    }
    const release = buildRelease({ root, sha, repository, ref, workflow, runId, runAttempt });

    const check = option(argv, '--check', undefined);
    if (check) {
      const existing = JSON.parse(readFileSync(check, 'utf8'));
      if (existing.sourceDigest !== release.manifest.sourceDigest) {
        console.error(
          'Release manifest does not match this tree: ' +
            String(existing.sourceDigest) +
            ' != ' +
            release.manifest.sourceDigest,
        );
        process.exit(1);
      }
    }

    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'manifest.json'), release.manifestSource);
    writeFileSync(join(out, 'sbom.cdx.json'), release.sbomSource);
    writeFileSync(join(out, 'provenance.intoto.json'), release.provenanceSource);
    console.log(
      JSON.stringify({
        event: 'release.manifest',
        sha: release.manifest.sha,
        sourceDigest: release.manifest.sourceDigest,
        policyRevision: release.manifest.policy.revision,
        contractChecksum: release.manifest.contractChecksum,
        sbomComponents: release.manifest.sbom.components,
      }),
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
