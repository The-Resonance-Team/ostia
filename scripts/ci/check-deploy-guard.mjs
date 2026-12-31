#!/usr/bin/env bun
/**
 * Enforce the deploy workflow's production guard invariants.
 *
 * The runtime guard in scripts/deploy/guard.mjs is only effective if the
 * workflow still runs it before any production side effect, downloads the
 * staging evidence, serializes deploys and keeps production behind its
 * approval environment. This static check fails when an edit removes one of
 * those pieces, and the lane runs on every pull request.
 */
import { readFileSync } from 'node:fs';

export const DEPLOY_WORKFLOW = '.github/workflows/deploy.yml';

export function checkDeployWorkflow(source) {
  const problems = [];
  const require = (pattern, message) => {
    if (!pattern.test(source)) problems.push(message);
  };

  require(/^concurrency:\s*$/mu, 'deploy must declare a concurrency group');
  require(/cancel-in-progress:\s*false/u, 'deploy concurrency must not cancel in progress');
  require(/group:\s*deploy-.*github\.event\.inputs\.environment/u, 'deploy concurrency group must be keyed by the target environment');
  require(/^\s+environment:\s*$/mu, 'deploy job must declare a GitHub environment');
  require(/environment:\s*\n\s+name:\s*\$\{\{/u, 'deploy job must run in the named approval environment');
  require(/staging-run-id:/u, 'deploy workflow must take the staging run id');
  require(/name:\s*staging-evidence/u, 'deploy workflow must upload the staging evidence artifact');
  require(/gh run download/u, 'deploy workflow must download the staging evidence artifact');
  require(/STAGING_RUN_ID/u, 'deploy workflow must address the staging run explicitly');

  const guard = source.indexOf('scripts/deploy/guard.mjs');
  const deploy = source.indexOf('scripts/deploy/deploy.mjs');
  const migration = source.indexOf('Migration job');
  const ready = source.indexOf('scripts/deploy/readiness.mjs');
  if (ready === -1 || ready < guard || ready > migration) {
    problems.push('deployment readiness must run after the guard and before migrations');
  }
  require(/name: Migration job\s+if: steps\.ready\.outputs\.enabled == 'true'/u, 'migration job must require deployment readiness');
  require(/name: Deploy candidate\s+if: steps\.ready\.outputs\.enabled == 'true'/u, 'deploy must require deployment readiness');
  require(/^ {6}OSTIA_DEPLOY_ENABLED: \$\{\{ vars\.OSTIA_DEPLOY_ENABLED \}\}$/mu, 'both deploy entry points must share the deployment flag');
  require(/^ {6}OSTIA_API_URL: \$\{\{ vars\.OSTIA_API_URL \}\}$/mu, 'both deploy entry points must share the API origin');
  require(/^ {6}DATABASE_CONFIGURED: \$\{\{ secrets\.DATABASE_URL != '' \}\}$/mu, 'both deploy entry points must share database presence without its value');
  const policy = source.indexOf('scripts/release/policy-gate.mjs');
  if (guard === -1) problems.push('production deploy guard is missing');
  else {
    if (deploy !== -1 && guard > deploy) {
      problems.push('deploy guard must run before the deploy adapter');
    }
    if (migration !== -1 && guard > migration) {
      problems.push('deploy guard must run before the migration job');
    }
  }
  require(/--staging-evidence/u, 'deploy guard must read the staging evidence');
  require(/--manifest/u, 'deploy guard must compare the release manifest');

  if (policy === -1) problems.push('access-flows policy gate is missing');
  else if (deploy !== -1 && policy > deploy) {
    problems.push('policy gate must run before the deploy adapter');
  }

  return problems;
}

if (import.meta.main) {
  try {
    const problems = checkDeployWorkflow(readFileSync(DEPLOY_WORKFLOW, 'utf8'));
    if (problems.length > 0) {
      console.error('Deploy workflow guard check failed:');
      for (const problem of problems) console.error('  ' + problem);
      process.exit(1);
    }
    console.log('Deploy workflow keeps the production guard, staging evidence and serialization.');
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
