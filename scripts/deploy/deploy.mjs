#!/usr/bin/env bun
/**
 * Run the hosting adapter for one environment.
 *
 * Apply the same cost and configuration checks as preflight before invoking
 * infra/<environment>/deploy.sh. ADR 0023 keeps hosting free-only; a configured
 * adapter alone is not permission to spend or evidence of a real deployment.
 */
import { spawnSync } from 'node:child_process';
import { deploymentReadiness } from './readiness.mjs';

const argv = process.argv.slice(2);
const option = (name) => {
  const index = argv.indexOf(name);
  return index === -1 ? undefined : (argv[index + 1] ?? '');
};

const environment = option('--environment') ?? process.env.OSTIA_ENVIRONMENT;
const sha = option('--sha') ?? process.env.RELEASE_SHA;
if (!['staging', 'production'].includes(environment) || !/^[a-f0-9]{40}$/u.test(sha ?? '')) {
  console.error(
    'Usage: bun scripts/deploy/deploy.mjs --environment <staging|production> --sha <40-character commit SHA>',
  );
  process.exit(2);
}

const { enabled, missing } = deploymentReadiness({
  ...process.env,
  OSTIA_ENVIRONMENT: environment,
});
if (!enabled) {
  console.error(
    `Deployment blocked. Missing or blocked: ${missing.join(', ')}. No provider invoked. Hosting blockers are not approval variables. See docs/runbooks/staging.md.`,
  );
  process.exit(1);
}

const adapter = 'infra/' + environment + '/deploy.sh';
console.log(JSON.stringify({ event: 'deploy.start', environment, sha, adapter }));
const result = spawnSync('bash', [adapter], {
  stdio: 'inherit',
  env: { ...process.env, OSTIA_ENVIRONMENT: environment, RELEASE_SHA: sha },
});
if ((result.status ?? 1) !== 0) {
  console.error(
    JSON.stringify({ event: 'deploy.failed', environment, sha, status: result.status }),
  );
  process.exit(result.status ?? 1);
}
console.log(JSON.stringify({ event: 'deploy.complete', environment, sha }));
