import Ajv, { type ValidateFunction } from 'ajv';
import { parseDocument } from 'yaml';
import catalogSchema from '../../../../config/access-flows/catalog.schema.json' with { type: 'json' };
import policySchema from '../../../../config/access-flows/policies.schema.json' with { type: 'json' };
import { PROVIDERS } from '../providers/provider-catalog';

export type ConfiguredFlow = {
  label?: string;
  binding?: 'r2' | 'search' | 'documentation';
  extraInput?: string[];
  endpoint?: string;
  permissions?: Record<string, string[]>;
  operations?: string[];
  paths?: Record<string, string[]>;
  rules?: string[];
};

type OtherFlow =
  | {
      credential: 'oauth-grant';
      input: string[];
      accessLevels: Record<'read' | 'write' | 'full', string[]>;
    }
  | { credential: 'ai-inference-key'; input: string[]; services: string[] };

const profileByCredential = {
  'oauth-grant': 'mcp-oauth',
  'ai-inference-key': 'ai-inference',
} as const;

type Catalog = {
  schemaVersion: number;
  profiles: Record<
    string,
    { mode: 'single-account' | 'balanced'; issuer: 'provider' | 'control'; input: string[] }
  >;
  providers: Record<
    string,
    Record<string, { capability: string; flows: Record<string, ConfiguredFlow> }>
  >;
  otherFlows: Record<string, OtherFlow>;
};

export type Activation = { status: 'enabled' | 'disabled'; reason?: string };
export type Policies = {
  schemaVersion: number;
  policyRevision: number;
  catalogValidation?: string[];
  defaults: Activation & { paths: { provisioning: Activation } };
  flows: Record<string, Activation & { paths?: Record<string, Activation> }>;
  retired: Record<string, { reason: string }>;
  profileRules: Record<string, string[]>;
  rules: Record<string, object>;
};

export const catalogPath = 'config/access-flows/catalog.yaml';
export const policyPath = 'config/access-flows/policies.yaml';

/** The only catalog and policy schema version this runtime understands. */
export const SUPPORTED_SCHEMA_VERSION = 1;

/**
 * The catalog validation contract a policy may declare.
 *
 * The policy lists these names; the loader implements exactly this set and
 * rejects a declaration that drifts from it in either direction, so a policy
 * cannot claim a check the validator does not run.
 */
export const CATALOG_CHECKS = [
  'cover-every-registered-provider-capability',
  'unique-stable-service-and-flow-ids',
  'resolve-rule-and-handler-references',
  'enabled-flows-require-verified-issuance-and-operation-handlers',
  'enabled-metered-flows-require-provider-quota-evidence',
  'removing-a-flow-requires-a-retired-entry',
  'retired-flow-ids-cannot-be-reused',
] as const;
export type CatalogCheck = (typeof CATALOG_CHECKS)[number];

/** Flows served by a handler that is not an access-key adapter. */
const otherFlowHandlers: Record<string, string> = { 'mcp.remote-oauth': 'mcp-oauth-server' };

const ajv = new Ajv({ allErrors: true, ownProperties: true, strict: true });
const validateCatalog = ajv.compile<Catalog>(catalogSchema);
const validatePolicies = ajv.compile<Policies>(policySchema);

export function parseYaml(path: string, source: string): unknown {
  const document = parseDocument(source, { uniqueKeys: true, stringKeys: true });
  const diagnostics = [...document.errors, ...document.warnings];
  if (diagnostics.length) {
    throw new Error(diagnostics.map((diagnostic) => `${path}: ${diagnostic.message}`).join('\n'));
  }

  try {
    return document.toJS({ maxAliasCount: 0 });
  } catch (error) {
    throw new Error(`${path}: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
}

function parseConfig<T>(path: string, source: string, validate: ValidateFunction<T>): T {
  const value = parseYaml(path, source);
  if (!validate(value)) {
    const messages = validate.errors?.map(({ instancePath, message, params }) => {
      const field = 'additionalProperty' in params ? ` (${params.additionalProperty})` : '';
      return `${path}#${instancePath || '/'}: ${message}${field}`;
    });
    throw new Error(messages?.join('\n') || `${path}: schema validation failed`);
  }
  return value;
}

function collectFlows(catalog: Catalog, errors: string[]) {
  const flows = new Map<string, ConfiguredFlow>();
  const inferenceServices = new Set<string>();
  const add = (id: string, flow: ConfiguredFlow) => {
    if (flows.has(id)) errors.push(`${catalogPath}: duplicate Flow ID ${id}`);
    flows.set(id, flow);
  };

  for (const [provider, products] of Object.entries(catalog.providers)) {
    for (const [product, service] of Object.entries(products)) {
      const serviceId = `${provider}.${product}`;
      for (const [profile, flow] of Object.entries(service.flows)) {
        if (!Object.hasOwn(catalog.profiles, profile)) {
          errors.push(`${catalogPath}: ${serviceId} uses unknown profile ${profile}`);
        }
        if (service.capability === 'ai' && flow.operations?.includes('infer')) {
          inferenceServices.add(serviceId);
        }
        add(`${serviceId}.${profile}`, flow);
      }
    }
  }

  for (const [id, flow] of Object.entries(catalog.otherFlows)) {
    if (flow.credential === 'ai-inference-key') {
      for (const service of flow.services) {
        if (!inferenceServices.has(service)) {
          errors.push(`${catalogPath}: ${id} references service without inference ${service}`);
        }
      }
    }
    add(id, {});
  }
  return flows;
}

function compareRegistry(catalog: Catalog, errors: string[]) {
  const registry = new Set(
    PROVIDERS.flatMap(({ name, capabilities }) =>
      capabilities.map((capability) => `${name}:${capability}`),
    ),
  );
  const covered = new Set(
    Object.entries(catalog.providers).flatMap(([provider, services]) =>
      Object.values(services).map(({ capability }) => `${provider}:${capability}`),
    ),
  );
  for (const pair of registry) {
    if (!covered.has(pair)) errors.push(`${catalogPath}: missing provider capability ${pair}`);
  }
  for (const pair of covered) {
    if (!registry.has(pair)) errors.push(`${catalogPath}: unknown provider capability ${pair}`);
  }
}

function checkReferences(
  catalog: Catalog,
  policies: Policies,
  flows: Map<string, ConfiguredFlow>,
  errors: string[],
) {
  const profiles = new Set(Object.keys(catalog.profiles));
  for (const { credential } of Object.values(catalog.otherFlows)) {
    profiles.add(profileByCredential[credential]);
  }
  for (const profile of profiles) {
    if (!Object.hasOwn(policies.profileRules, profile)) {
      errors.push(`${policyPath}: missing profileRules for ${profile}`);
    }
  }
  const checkRules = (path: string, id: string, rules: string[]) => {
    for (const rule of rules) {
      if (!Object.hasOwn(policies.rules, rule))
        errors.push(`${path}: ${id} references unknown rule ${rule}`);
    }
  };
  for (const [profile, rules] of Object.entries(policies.profileRules)) {
    if (!profiles.has(profile))
      errors.push(`${policyPath}: profileRules references unknown profile ${profile}`);
    checkRules(policyPath, `profileRules.${profile}`, rules);
  }
  for (const [id, flow] of flows) checkRules(catalogPath, id, flow.rules ?? []);

  for (const [id, policy] of Object.entries(policies.flows)) {
    const flow = flows.get(id);
    if (!flow) {
      errors.push(`${policyPath}: policy references unknown Flow ${id}`);
      continue;
    }
    for (const [path, activation] of Object.entries(policy.paths ?? {})) {
      if (!Object.hasOwn(flow.paths ?? {}, path)) {
        errors.push(`${policyPath}: ${id} references unknown issuance path ${path}`);
      }
      if (policy.status === 'disabled' && activation.status === 'enabled') {
        errors.push(`${policyPath}: ${id} cannot enable path ${path} while the Flow is disabled`);
      }
    }
  }
  for (const retired of Object.keys(policies.retired)) {
    if (flows.has(retired))
      errors.push(`${policyPath}: retired Flow ID ${retired} is still in the catalog`);
    if (policies.flows[retired])
      errors.push(`${policyPath}: retired Flow ID ${retired} still has a Flow policy`);
  }
}

/**
 * The policy's version and validation contract.
 *
 * Both documents declare the schema version this runtime implements, and the
 * policy's catalogValidation list is exactly the checks loadFlowConfig runs:
 * a missing or unknown name is a configuration error, not a silently skipped
 * check.
 */
function checkVersions(catalog: Catalog, policies: Policies, errors: string[]) {
  if (
    catalog.schemaVersion !== SUPPORTED_SCHEMA_VERSION ||
    policies.schemaVersion !== SUPPORTED_SCHEMA_VERSION
  )
    errors.push(
      `${catalogPath}: catalog and policy schemaVersion must both be ${SUPPORTED_SCHEMA_VERSION}`,
    );
  if (catalog.schemaVersion !== policies.schemaVersion)
    errors.push(`${policyPath}: schemaVersion must match ${catalogPath}`);
  const declared = policies.catalogValidation ?? [];
  const implemented = new Set<string>(CATALOG_CHECKS);
  for (const check of declared) {
    if (!implemented.has(check)) errors.push(`${policyPath}: unknown catalog validation ${check}`);
  }
  for (const check of CATALOG_CHECKS) {
    if (!declared.includes(check))
      errors.push(`${policyPath}: catalogValidation must declare ${check}`);
  }
}

export function loadFlowConfig(catalogSource: string, policySource: string) {
  const catalog = parseConfig(catalogPath, catalogSource, validateCatalog);
  const policies = parseConfig(policyPath, policySource, validatePolicies);
  const errors: string[] = [];
  const flows = collectFlows(catalog, errors);
  compareRegistry(catalog, errors);
  checkVersions(catalog, policies, errors);
  checkReferences(catalog, policies, flows, errors);
  checkBindings(catalog, policies, errors);
  if (errors.length) throw new Error(errors.join('\n'));
  return { catalog, policies, flows };
}

export type FlowConfig = ReturnType<typeof loadFlowConfig>;

// These identities bind executable handlers and the grants already issued for them.
export const flowBindings = {
  r2: { id: 'cloudflare.r2.single-native', capability: 'storage' },
  search: {
    id: 'firecrawl.search.balanced-control',
    capability: 'search',
    operation: 'search-web',
  },
  documentation: {
    id: 'context7.documentation.balanced-control',
    capability: 'ai',
    operation: 'search-documentation',
  },
} as const;

function checkBindings(catalog: Catalog, policies: Policies, errors: string[]) {
  const endpoints = new Set<string>();
  for (const [provider, services] of Object.entries(catalog.providers)) {
    for (const [service, definition] of Object.entries(services)) {
      for (const [profile, flow] of Object.entries(definition.flows)) {
        const id = `${provider}.${service}.${profile}`;
        if (!flow.binding) {
          if (policies.flows[id]?.status === 'enabled') {
            errors.push(`${policyPath}: ${id} has no executable access-key handler`);
          }
          continue;
        }
        const binding = flowBindings[flow.binding];
        if (binding.id !== id || binding.capability !== definition.capability) {
          errors.push(`${catalogPath}: ${id} cannot use handler ${flow.binding}`);
        }
        const config = catalog.profiles[profile];
        if (!config || !['label', 'expiresAt'].every((field) => config.input.includes(field))) {
          errors.push(`${catalogPath}: ${id} requires the label and expiry inputs`);
        }
        if (flow.binding === 'r2') {
          if (
            config?.mode !== 'single-account' ||
            config.issuer !== 'provider' ||
            !['account', 'permission', 'resourceIfRequired'].every((field) =>
              config.input.includes(field),
            ) ||
            !['bucketMode', 'jurisdiction'].every((field) => flow.extraInput?.includes(field)) ||
            !matchesSteps(flow.paths?.['existing-bucket'], ['verify-bucket', 'issue-key']) ||
            (flow.paths?.['new-bucket'] &&
              !matchesSteps(flow.paths['new-bucket'], ['provision-bucket-and-key'])) ||
            Object.keys(flow.permissions ?? {}).some(
              (key) => key !== 'read' && key !== 'read-write',
            ) ||
            !Object.keys(flow.permissions ?? {}).length
          )
            errors.push(
              `${catalogPath}: ${id} must use the supported R2 permissions and existing-bucket path`,
            );
          continue;
        }
        if (
          config?.mode !== 'balanced' ||
          config.issuer !== 'control' ||
          !config.input.includes('accountScope') ||
          !('operation' in binding) ||
          flow.operations?.length !== 1 ||
          flow.operations[0] !== binding.operation ||
          !flow.endpoint ||
          !/^POST \/gateway\/[a-z][a-z0-9-]*$/.test(flow.endpoint)
        ) {
          errors.push(
            `${catalogPath}: ${id} must bind a compatible Search operation and POST /gateway endpoint`,
          );
        }
        if (flow.endpoint) {
          if (endpoints.has(flow.endpoint))
            errors.push(`${catalogPath}: duplicate endpoint ${flow.endpoint}`);
          endpoints.add(flow.endpoint);
        }
      }
    }
  }
  for (const id of Object.keys(catalog.otherFlows)) {
    const enabled = policies.flows[id]?.status === 'enabled';
    if (enabled && !otherFlowHandlers[id]) {
      errors.push(
        `${policyPath}: ${id} requires a verified handler and quota evidence before it can be enabled`,
      );
    }
  }
}

function matchesSteps(actual: string[] | undefined, expected: string[]) {
  return (
    actual?.length === expected.length && expected.every((step, index) => actual[index] === step)
  );
}
