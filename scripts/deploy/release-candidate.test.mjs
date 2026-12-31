import { expect, test } from 'bun:test';
import { fixture, releaseArtifact } from './candidate-fixture.mjs';

test('workflow_run metadata may name a newer main commit than the release artifact built', () => {
  fixture(({ responses, invoke }) => {
    responses['workflows/release.yml'].workflow_runs[0].head_sha = 'c'.repeat(40);
    const result = invoke();
    expect(result.exit).toBe(0);
    expect(result.output).toContain('release-run-id=20\n');
    expect(result.calls).toContain('release-candidate-20');
  });
});

test('matching run metadata cannot authorize an artifact built for another commit', () => {
  fixture(({ responses, invoke }) => {
    responses.releaseArtifacts['20'] = releaseArtifact('c'.repeat(40));
    const result = invoke();
    expect(result.exit).toBe(1);
    expect(result.output).toBe('');
    expect(result.error).toContain('release');
  });
});

test('release approval requires a successful main run and a live candidate artifact', () => {
  for (const bad of [
    null,
    { status: 'in_progress' },
    { conclusion: 'failure' },
    { head_branch: 'feature' },
    { event: 'pull_request' },
  ]) {
    fixture(({ responses, invoke }) => {
      const runs = responses['workflows/release.yml'].workflow_runs;
      responses['workflows/release.yml'].workflow_runs = bad ? [{ ...runs[0], ...bad }] : [];
      expect(invoke().exit).toBe(1);
    });
  }
  for (const artifacts of [[], [{ name: 'release-candidate-20', expired: true }]]) {
    fixture(({ responses, invoke }) => {
      responses['runs/20/artifacts'].artifacts = artifacts;
      expect(invoke().exit).toBe(1);
    });
  }
});

test('release provenance must bind the manifest digest, repository, commit and successful run', () => {
  for (const mutate of [
    (proof) => {
      proof.subject[0].digest.sha256 = 'f'.repeat(64);
    },
    (proof) => {
      proof.predicate.buildDefinition.externalParameters.runId = '99';
    },
    (proof) => {
      proof.predicate.buildDefinition.externalParameters.repository = 'other/repo';
    },
    (proof) => {
      proof.predicate.buildDefinition.externalParameters.sha = 'c'.repeat(40);
    },
  ]) {
    fixture(({ responses, invoke }) => {
      mutate(responses.releaseArtifacts['20'].provenance);
      expect(invoke().exit).toBe(1);
    });
  }
});
