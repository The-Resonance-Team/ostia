import { expect, test } from 'bun:test';
import { fixture, sha } from './candidate-fixture.mjs';

test('RC eligibility requires successful main checks and a release for the exact SHA', () => {
  fixture(({ invoke }) => {
    const result = invoke();
    expect(result.exit).toBe(0);
    expect(result.output).toBe('release-run-id=20\nstaging-run-id=\n');
    expect(result.calls).toContain(`head_sha=${sha}`);
    expect(result.calls).toContain('branch=main');
    expect(result.calls).toContain('release-candidate-20');
    expect(result.calls).not.toContain('staging-evidence');
  });
});

test('failed, pending, absent or wrong-commit checks cannot authorize a tag', () => {
  for (const name of ['ci.yml', 'security.yml', 'codeql.yml']) {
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
    expect(result.output).toBe('release-run-id=20\nstaging-run-id=42\n');
    expect(result.calls).toContain('download');
    expect(result.calls).toContain('environments/production');
    expect(result.calls).toContain('dedicated-token');
  });
});

test('stable tags fail closed without the dedicated environment-read credential', () => {
  fixture(({ invoke }) => {
    const result = invoke('v1.2.3', { candidateEnvironmentToken: false });
    expect(result.exit).toBe(1);
    expect(result.output).toBe('');
    expect(result.error).toContain('CANDIDATE_ENVIRONMENT_TOKEN');
    expect(result.calls).not.toContain('environments/production');
    expect(result.calls).not.toContain('staging-evidence');
    expect(invoke('v1.2.3-rc.1', { candidateEnvironmentToken: false }).exit).toBe(0);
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
    { sourceDigest: 'sha256:' + 'c'.repeat(64) },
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
      expect(result.calls).not.toContain('staging-evidence');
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
      expect(result.calls).not.toContain('staging-evidence');
    });
  }
});
