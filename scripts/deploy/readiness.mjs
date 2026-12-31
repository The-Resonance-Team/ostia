import { appendFileSync, statSync } from 'node:fs';
import { HOSTING_BLOCKERS } from './hosting-policy.mjs';
import { tagTarget } from './tag.mjs';

function isApiOrigin(value) {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      url.pathname === '/' &&
      !url.search &&
      !url.hash &&
      !/(^|\.)invalid\.?$/u.test(url.hostname)
    );
  } catch {
    return false;
  }
}

function hasAdapter(path) {
  const file = statSync(path, { throwIfNoEntry: false });
  return file?.isFile() && file.size > 0;
}

// Only the presence of the database secret crosses the preflight boundary.
export function deploymentReadiness(env, adapterReady = hasAdapter) {
  const environment = env.OSTIA_ENVIRONMENT;
  if (!['staging', 'production'].includes(environment))
    throw new Error('Invalid deployment environment');
  const missing = [];
  try {
    if (tagTarget(env.RELEASE_TAG).environment !== environment) missing.push('RELEASE_TAG');
  } catch {
    missing.push('RELEASE_TAG');
  }
  if (!/^[a-f0-9]{40}$/u.test(env.RELEASE_SHA ?? '')) missing.push('RELEASE_SHA');
  if (env.DATABASE_CONFIGURED !== 'true') missing.push('DATABASE_URL');
  if (!isApiOrigin(env.OSTIA_API_URL)) missing.push('OSTIA_API_URL');
  const adapter = `infra/${environment}/deploy.sh`;
  if (!adapterReady(adapter)) missing.push(adapter);
  const configured = missing.length === 0;
  missing.push(...HOSTING_BLOCKERS);
  return { configured, enabled: missing.length === 0, missing };
}

if (import.meta.main) {
  const { enabled, missing } = deploymentReadiness(process.env);
  appendFileSync(process.env.GITHUB_OUTPUT, `enabled=${enabled}\n`);
  if (!enabled) {
    const message = `Deployment pending. Missing or blocked: ${missing.join(', ')}. No migration or deployment attempted. Hosting blockers are reviewed source, not approval variables (ADR 0023).`;
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `## Deployment pending\n\n${message}\n\nSee docs/runbooks/staging.md.\n`,
    );
    console.error(`::error::${message}`);
    process.exitCode = 1;
  }
}
