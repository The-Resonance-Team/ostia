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

  test('fails when the staging run input is removed', () => {
    const broken = real.replace(/^\s+staging-run-id:.*$/mu, '');
    expect(checkDeployWorkflow(broken)).toContain('deploy workflow must take the staging run id');
  });

  test('fails when the approval environment is dropped', () => {
    const broken = real.replace(/environment:\n\s+name: .*/u, '');
    expect(checkDeployWorkflow(broken)).toContain(
      'deploy job must run in the named approval environment',
    );
  });
});
