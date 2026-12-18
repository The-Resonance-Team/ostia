#!/usr/bin/env bun
/**
 * SLSA v1 provenance for one release candidate.
 *
 * The statement names the release manifest as its subject (SHA-256), so the
 * provenance is only valid for exactly the source facts that manifest records.
 * No timestamps are written: the same commit and workflow inputs produce the
 * same document.
 */
export const PROVENANCE_BUILD_TYPE = 'https://ostia.dev/buildtypes/release-candidate/v1';

export function createProvenance({
  manifestSha256,
  repository,
  ref,
  sha,
  workflow,
  runId,
  runAttempt = '1',
}) {
  const builderId = 'https://github.com/' + repository + '/actions/runs/' + runId;
  return {
    _type: 'https://in-toto.io/Statement/v1',
    subject: [{ name: 'ostia-release', digest: { sha256: manifestSha256 } }],
    predicateType: 'https://slsa.dev/provenance/v1',
    predicate: {
      buildDefinition: {
        buildType: PROVENANCE_BUILD_TYPE,
        externalParameters: { repository, ref, sha, workflow, runId, runAttempt },
        internalParameters: {},
        resolvedDependencies: [
          { uri: 'git+https://github.com/' + repository + '@' + sha, digest: { gitCommit: sha } },
        ],
      },
      runDetails: {
        builder: { id: builderId },
        metadata: {
          invocationId: builderId + '/attempts/' + runAttempt,
        },
      },
    },
  };
}
