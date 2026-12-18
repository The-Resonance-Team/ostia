import { execFileSync } from 'node:child_process';
import { isRecord } from '../../apps/api/src/record';
import {
  catalogPath,
  loadFlowConfig,
  parseYaml,
  policyPath,
  type FlowConfig,
  type Policies,
} from '../../apps/api/src/flows/flow-config';

const root = new URL('../../', import.meta.url);

function git(...args: string[]) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' });
}

function historyMap(value: unknown, path: string) {
  if (!isRecord(value)) throw new Error(`${path}: expected a mapping in the base revision`);
  return value;
}

function previousFlowIds(source: unknown, path: string) {
  const catalog = historyMap(source, path);
  const providers = historyMap(catalog.providers, `${path}#providers`);
  const ids = Object.keys(historyMap(catalog.otherFlows, `${path}#otherFlows`));
  for (const [provider, entry] of Object.entries(providers)) {
    const services = historyMap(entry, `${path}#providers.${provider}`);
    for (const [service, definition] of Object.entries(services)) {
      const location = `${path}#providers.${provider}.${service}`;
      const product = historyMap(definition, location);
      const profiles = historyMap(product.flows, `${location}.flows`);
      for (const profile of Object.keys(profiles)) ids.push(`${provider}.${service}.${profile}`);
    }
  }
  return ids;
}

function checkHistory(
  policies: Policies,
  flows: FlowConfig['flows'],
  policySource: string,
  errors: string[],
) {
  const base = process.env.BASE_SHA || 'HEAD';
  // GitHub uses an all-zero before SHA for the first push of a branch.
  if (/^0+$/.test(base)) return;
  const sha = git('merge-base', base, 'HEAD').trim();
  const paths = git('ls-tree', '-r', '--name-only', sha, '--', catalogPath, policyPath)
    .trim()
    .split('\n');
  if (paths.length === 1 && paths[0] === '') return;
  if (!paths.includes(catalogPath) || !paths.includes(policyPath)) {
    errors.push(`Base ${sha} must contain both ${catalogPath} and ${policyPath}`);
    return;
  }

  // Read IDs from the base's historical layout so schema changes can ship with policy edits.
  const baseCatalog = `${base}:${catalogPath}`;
  const basePolicy = `${base}:${policyPath}`;
  const previousCatalog = parseYaml(baseCatalog, git('show', `${sha}:${catalogPath}`));
  const previousPolicy = historyMap(
    parseYaml(basePolicy, git('show', `${sha}:${policyPath}`)),
    basePolicy,
  );
  for (const id of previousFlowIds(previousCatalog, baseCatalog)) {
    if (!flows.has(id) && !Object.hasOwn(policies.retired, id)) {
      errors.push(`${policyPath}: removed Flow ${id} requires a retired entry`);
    }
  }
  for (const id of Object.keys(historyMap(previousPolicy.retired, `${basePolicy}#retired`))) {
    if (!Object.hasOwn(policies.retired, id))
      errors.push(`${policyPath}: retired entry ${id} must be retained`);
  }

  // A policy revision is a version, not a comment: it never goes backwards,
  // and any change to policies.yaml requires the next revision.
  const previousRevision = previousPolicy.policyRevision;
  if (typeof previousRevision === 'number') {
    if (policies.policyRevision < previousRevision)
      errors.push(
        `${policyPath}: policyRevision ${policies.policyRevision} is lower than ${previousRevision}`,
      );
    else if (
      policies.policyRevision === previousRevision &&
      git('show', `${sha}:${policyPath}`) !== policySource
    )
      errors.push(
        `${policyPath}: policy changed without bumping policyRevision ${previousRevision}`,
      );
  }
}

try {
  const [catalogSource, policySource] = await Promise.all([
    Bun.file(new URL(catalogPath, root)).text(),
    Bun.file(new URL(policyPath, root)).text(),
  ]);
  const { flows, policies } = loadFlowConfig(catalogSource, policySource);
  const errors: string[] = [];
  checkHistory(policies, flows, policySource, errors);
  if (errors.length) throw new Error(errors.join('\n'));
  process.stdout.write(
    `Validated ${flows.size} Control access Flows and ${Object.keys(policies.rules).length} rules.\n`,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
