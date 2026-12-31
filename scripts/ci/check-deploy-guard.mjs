#!/usr/bin/env bun
/** Enforce tag selection, approval, evidence and pre-migration checks. */
import { readFileSync } from 'node:fs';

export const DEPLOY_WORKFLOW = '.github/workflows/deploy.yml';

export function checkDeployWorkflow(source) {
  let workflow;
  try {
    workflow = Bun.YAML.parse(source);
  } catch {
    return ['deploy workflow must be valid YAML'];
  }
  const problems = [];
  const require = (condition, message) => {
    if (!condition) problems.push(message);
  };
  const candidate = workflow?.jobs?.candidate;
  const deploy = workflow?.jobs?.deploy;
  const steps = deploy?.steps ?? [];
  const index = (path) => steps.findIndex((step) => step.run?.includes(path));
  const step = (name) => steps.find((item) => item.name === name);
  const input = (name) => '${{ needs.candidate.outputs.' + name + ' }}';

  require(Object.keys(workflow?.on ?? {}).join(',') === 'push' &&
    JSON.stringify(workflow.on.push?.tags) === '["v*"]' &&
    !workflow.on.push?.branches, 'deploy must trigger only on release tag pushes');
  require(workflow?.concurrency, 'deploy must declare a concurrency group');
  require(workflow?.concurrency?.cancelInProgress === undefined &&
    workflow?.concurrency?.['cancel-in-progress'] ===
      false, 'deploy concurrency must not cancel in progress');
  require(workflow?.concurrency?.group ===
    "deploy-${{ contains(github.ref_name, '-rc.') && 'staging' || 'production' }}", 'deploy concurrency group must be keyed by the target environment');
  require(candidate?.if ===
    "github.repository == 'The-Resonance-Team/ostia' && github.event.created == true && github.event.deleted == false && github.event.forced == false", 'candidate must reject foreign repositories, deletions and replaced tags');
  require(candidate?.outputs?.environment === '${{ steps.tag.outputs.environment }}' &&
    candidate?.outputs?.sha === '${{ steps.tag.outputs.sha }}' &&
    candidate?.outputs?.['ref-sha'] === '${{ steps.tag.outputs.ref-sha }}' &&
    candidate?.outputs?.tag ===
      '${{ steps.tag.outputs.tag }}', 'candidate outputs must bind the verified tag, SHA and environment');
  require(candidate?.outputs?.['staging-run-id'] ===
    '${{ steps.checks.outputs.staging-run-id }}', 'verified candidate must provide the staging run id');
  require(candidate?.outputs?.['release-run-id'] ===
    '${{ steps.checks.outputs.release-run-id }}', 'verified candidate must provide the release artifact run id');
  const candidateSteps = candidate?.steps ?? [];
  require(candidateSteps.find((item) => item.id === 'tag')?.run === 'bun scripts/deploy/tag.mjs' &&
    candidateSteps.find((item) => item.id === 'checks')?.run ===
      'bun scripts/deploy/candidate.mjs', 'candidate must validate the release tag and successful checks');
  require(deploy?.needs === 'candidate', 'deploy must depend on verified candidate');
  require(deploy?.environment?.name ===
    input('environment'), 'deploy job must run in the named approval environment');
  for (const [name, value] of Object.entries({
    OSTIA_ENVIRONMENT: input('environment'),
    RELEASE_SHA: input('sha'),
    RELEASE_TAG: input('tag'),
    RELEASE_REF_SHA: input('ref-sha'),
  })) {
    require(deploy?.env?.[name] === value, 'deploy inputs must come from the verified candidate');
  }
  require(deploy?.env?.OSTIA_API_URL ===
    '${{ vars.OSTIA_API_URL }}', 'both deploy entry points must share the API origin');
  require(deploy?.env?.DATABASE_CONFIGURED === "${{ secrets.DATABASE_URL != '' }}" &&
    !deploy?.env
      ?.DATABASE_URL, 'both deploy entry points must share database presence without its value');
  require(index('scripts/deploy/tag.mjs') >= 0 &&
    index('scripts/deploy/tag.mjs') <
      index(
        'scripts/release/manifest.mjs',
      ), 'deploy must revalidate the tag after approval and before release side effects');
  require(step('Download staging evidence')?.env?.STAGING_RUN_ID === input('staging-run-id') &&
    step('Download staging evidence')?.run?.includes(
      'gh run download',
    ), 'deploy workflow must download the verified staging run evidence');
  require(steps.some(
    (item) => item.with?.name === 'staging-evidence',
  ), 'deploy workflow must upload the staging evidence artifact');
  const guard = index('scripts/deploy/guard.mjs');
  const migration = steps.indexOf(step('Migration job'));
  const releaseDownload = steps.indexOf(step('Download verified release candidate'));
  const manifest = index('scripts/release/manifest.mjs');
  require(releaseDownload >= 0 &&
    releaseDownload < manifest &&
    manifest < guard &&
    manifest < migration &&
    step('Download verified release candidate')?.env?.RELEASE_RUN_ID === input('release-run-id') &&
    step('Download verified release candidate')?.run?.includes('gh run download') &&
    steps[manifest]?.run?.includes(
      '--check .scratch/release-candidate/manifest.json',
    ), 'deploy must compare the regenerated manifest to its verified release artifact');

  const adapter = index('scripts/deploy/deploy.mjs');
  const ready = index('scripts/deploy/readiness.mjs');
  const policy = index('scripts/release/policy-gate.mjs');
  require(guard !== -1, 'production deploy guard is missing');
  if (guard !== -1) {
    require(adapter === -1 || guard < adapter, 'deploy guard must run before the deploy adapter');
    require(migration === -1 ||
      guard < migration, 'deploy guard must run before the migration job');
    require(steps[guard].if === "env.OSTIA_ENVIRONMENT == 'production'" &&
      steps[guard].env?.STAGING_RUN_ID === input('staging-run-id') &&
      ['--tag', '--staging-run-id', '--staging-evidence', '--manifest'].every((flag) =>
        steps[guard].run.includes(flag),
      ), 'production guard must compare the release tag, selected run, manifest and staging evidence');
  }
  require(ready !== -1 &&
    ready > guard &&
    ready < migration, 'deployment readiness must run after the guard and before migrations');
  require(step('Migration job')?.if ===
    "steps.ready.outputs.enabled == 'true'", 'migration job must require deployment readiness');
  require(step('Deploy candidate')?.if ===
    "steps.ready.outputs.enabled == 'true'", 'deploy must require deployment readiness');
  require(policy !== -1, 'access-flows policy gate is missing');
  require(policy === -1 ||
    (policy < migration &&
      policy < adapter), 'policy gate must run before migration and deployment');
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
    console.log(
      'Deploy workflow keeps tag selection, production approval, staging evidence and serialization.',
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
