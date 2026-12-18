#!/usr/bin/env bun
/**
 * Required gate: the access-flows policy is present, versioned and matches the
 * release manifest.
 *
 * The catalog and policy are the deployed authorization source. A release
 * without them, with an unversioned policy, or with a manifest that records a
 * different revision or checksum than the checked-in documents is refused.
 *
 * Usage:
 *   bun scripts/release/policy-gate.mjs
 *   bun scripts/release/policy-gate.mjs --manifest .scratch/release/manifest.json
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CATALOG_PATH, POLICY_PATH, readAccessPolicy } from './source.mjs';

export function checkPolicyGate({ root = '.', manifest } = {}) {
  const problems = [];
  for (const path of [CATALOG_PATH, POLICY_PATH]) {
    if (!existsSync(join(root, path))) {
      problems.push(path + ': required access-flows policy file is missing');
    }
  }

  let policy;
  try {
    policy = readAccessPolicy(root);
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
    return { policy: null, problems };
  }

  if (manifest !== undefined) {
    const recorded = manifest?.policy;
    if (!recorded || typeof recorded !== 'object') {
      problems.push('release manifest has no policy block');
    } else {
      if (recorded.revision !== policy.revision) {
        problems.push(
          'release manifest policy revision ' +
            String(recorded.revision) +
            ' does not match the checked-in revision ' +
            policy.revision,
        );
      }
      if (recorded.checksum !== 'sha256:' + policy.checksum) {
        problems.push('release manifest policy checksum does not match the checked-in policy');
      }
    }
  }

  return { policy, problems };
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const option = (name, fallback) => {
    const index = argv.indexOf(name);
    return index === -1 ? fallback : argv[index + 1];
  };
  try {
    const root = option('--root', '.');
    const manifestPath = option('--manifest', undefined);
    const manifest = manifestPath ? JSON.parse(readFileSync(manifestPath, 'utf8')) : undefined;
    const { policy, problems } = checkPolicyGate({ root, manifest });
    if (problems.length > 0) {
      console.error('Access-flows policy gate failed:');
      for (const problem of problems) console.error('  ' + problem);
      process.exit(1);
    }
    console.log(
      JSON.stringify({ event: 'release.policy-gate.ok', policyRevision: policy.revision }),
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
