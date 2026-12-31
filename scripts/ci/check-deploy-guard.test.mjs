import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { checkDeployWorkflow, DEPLOY_WORKFLOW } from './check-deploy-guard.mjs';

const real = readFileSync(DEPLOY_WORKFLOW, 'utf8');

describe('deploy workflow guard check', () => {
  test('the checked-in deploy workflow satisfies every invariant', () => {
    expect(checkDeployWorkflow(real)).toEqual([]);
  });

  test('fails when the production guard step is removed', () => {
    const broken = real
      .split('\n')
      .filter((line) => !line.includes('scripts/deploy/guard.mjs'))
      .join('\n');
    expect(checkDeployWorkflow(broken)).toContain('production deploy guard is missing');
  });

  test('fails when deploys stop being serialized', () => {
    const broken = real.replace('cancel-in-progress: false', 'cancel-in-progress: true');
    expect(checkDeployWorkflow(broken)).toContain('deploy concurrency must not cancel in progress');
  });

  test('fails when the guard runs after the deploy adapter', () => {
    const withoutGuard = real
      .split('\n')
      .filter((line) => !line.includes('scripts/deploy/guard.mjs'))
      .join('\n');
    const broken = withoutGuard + '\n      - run: bun scripts/deploy/guard.mjs\n';
    expect(checkDeployWorkflow(broken)).toContain(
      'deploy guard must run before the deploy adapter',
    );
  });

  test('fails when the verified staging run output is removed', () => {
    const broken = real.replace(/^\s+staging-run-id:.*$/mu, '');
    expect(checkDeployWorkflow(broken)).toContain(
      'verified candidate must provide the staging run id',
    );
  });

  test('fails when the approval environment is dropped', () => {
    const broken = real.replace(/environment:\n\s+name: .*/u, '');
    expect(checkDeployWorkflow(broken)).toContain(
      'deploy job must run in the named approval environment',
    );
  });
});

describe('deployment readiness', () => {
  const job = Bun.YAML.parse(real).jobs.deploy;
  const steps = job.steps;
  const migration = steps.find((step) => step.name === 'Migration job');
  const deploy = steps.find((step) => step.name === 'Deploy candidate');

  test('a disabled or incomplete deployment cannot run migrations', () => {
    expect(migration.if).toBe("steps.ready.outputs.enabled == 'true'");
    expect(deploy.if).toBe(migration.if);
    expect(steps.findIndex((step) => step.id === 'ready')).toBeGreaterThan(
      steps.findIndex((step) => step.name === 'Production deploy guard'),
    );
    expect(steps.findIndex((step) => step.id === 'ready')).toBeLessThan(steps.indexOf(migration));
  });

  test('the workflow guard detects an unguarded migration', () => {
    const broken = real.replace(/(name: Migration job\s+)if: [^\n]+/u, '$1');
    expect(checkDeployWorkflow(broken)).toContain(
      'migration job must require deployment readiness',
    );
  });

  test('preflight and direct deploy receive the same secret-free inputs', () => {
    expect(job.env.RELEASE_TAG).toBe('${{ needs.candidate.outputs.tag }}');
    expect(job.env.RELEASE_SHA).toBe('${{ needs.candidate.outputs.sha }}');
    expect(job.env.OSTIA_API_URL).toBe('${{ vars.OSTIA_API_URL }}');
    expect(job.env.DATABASE_CONFIGURED).toBe("${{ secrets.DATABASE_URL != '' }}");
    expect(job.env.DATABASE_URL).toBeUndefined();
    expect(steps.find((step) => step.id === 'ready').env).toBeUndefined();
    expect(steps.find((step) => step.id === 'deploy').env).toBeUndefined();
    for (const name of ['OSTIA_API_URL', 'DATABASE_CONFIGURED']) {
      const broken = real.replace(new RegExp(`^ {6}${name}:.*\\n`, 'm'), '');
      expect(
        checkDeployWorkflow(broken).some((problem) => problem.includes('both deploy entry points')),
      ).toBe(true);
    }
  });

  test('only tag pushes request deployment; no main-release or dispatch fallback exists', () => {
    const workflow = Bun.YAML.parse(real);
    expect(workflow.on).toEqual({ push: { tags: ['v*'] } });
    expect(job.needs).toBe('candidate');
    expect(job.environment.name).toBe('${{ needs.candidate.outputs.environment }}');
    expect(Object.keys(job.env).sort()).toEqual([
      'DATABASE_CONFIGURED',
      'OSTIA_API_URL',
      'OSTIA_ENVIRONMENT',
      'RELEASE_REF_SHA',
      'RELEASE_SHA',
      'RELEASE_TAG',
    ]);
    for (const event of ['workflow_run', 'workflow_dispatch']) {
      const broken = real.replace('on:\n', `on:\n  ${event}:\n`);
      expect(checkDeployWorkflow(broken)).toContain(
        'deploy must trigger only on release tag pushes',
      );
    }
  });

  test('candidate selection and tag revalidation cannot be dropped', () => {
    for (const command of ['scripts/deploy/tag.mjs', 'scripts/deploy/candidate.mjs']) {
      expect(checkDeployWorkflow(real.replaceAll(command, 'missing.mjs')).length).toBeGreaterThan(
        0,
      );
    }
    expect(checkDeployWorkflow(real.replace('needs: candidate', 'needs: []'))).toContain(
      'deploy must depend on verified candidate',
    );
    expect(checkDeployWorkflow(real.replace('github.event.forced == false', 'true'))).toContain(
      'candidate must reject foreign repositories, deletions and replaced tags',
    );
  });

  test('the original tag ref and verified release artifact must survive the approval boundary', () => {
    expect(checkDeployWorkflow(real.replace(/^\s+ref-sha:.*$/mu, ''))).toContain(
      'candidate outputs must bind the verified tag, SHA and environment',
    );
    expect(checkDeployWorkflow(real.replace(/^\s+RELEASE_REF_SHA:.*$/mu, ''))).toContain(
      'deploy inputs must come from the verified candidate',
    );
    expect(
      checkDeployWorkflow(real.replace('--check .scratch/release-candidate/manifest.json', '')),
    ).toContain('deploy must compare the regenerated manifest to its verified release artifact');
  });

  test.each(['Production deploy guard', 'Migration job'])(
    'fails when the release manifest check moves after %s',
    (name) => {
      const lines = real.split('\n');
      const manifestStart = lines.findIndex((line) => line.includes('- name: Release manifest'));
      const manifestEnd = lines.findIndex(
        (line, index) => index > manifestStart && line.startsWith('      - name:'),
      );
      const manifestBlock = lines.slice(manifestStart, manifestEnd);
      const withoutManifest = [...lines.slice(0, manifestStart), ...lines.slice(manifestEnd)];
      const targetStart = withoutManifest.findIndex((line) => line.includes(`- name: ${name}`));
      const targetEnd = withoutManifest.findIndex(
        (line, index) => index > targetStart && line.startsWith('      - name:'),
      );
      const broken = [
        ...withoutManifest.slice(0, targetEnd),
        ...manifestBlock,
        ...withoutManifest.slice(targetEnd),
      ].join('\n');
      expect(checkDeployWorkflow(broken)).toContain(
        'deploy must compare the regenerated manifest to its verified release artifact',
      );
    },
  );
});
