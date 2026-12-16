import { ForbiddenException, Injectable } from '@nestjs/common';
import type {
  Capability,
  FlowCatalog,
  FlowDefinition,
  FlowPolicyState,
  FlowTemplate,
  GatewayOperation,
  ProviderName,
} from '@ostia/contracts';
import catalogYaml from '../../../../config/access-flows/catalog.yaml' with { type: 'text' };
import policiesYaml from '../../../../config/access-flows/policies.yaml' with { type: 'text' };
import { CLOUDFLARE_ONLY_QA } from '../config';
import { isCapability } from '../providers/capability';
import { isProviderName } from '../providers/provider';
import { flowBindings, loadFlowConfig, type FlowConfig } from './flow-config';

export const MCP_FLOW = 'mcp.remote-oauth';
export type GatewayFlow = FlowDefinition & {
  template: GatewayOperation;
  provider: ProviderName;
  capability: Capability;
  endpoint: string;
};

function describe(id: string) {
  return id.replaceAll('-', ' ').replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

@Injectable()
export class FlowPolicy {
  readonly config: FlowConfig;
  private readonly definitions = new Map<string, FlowDefinition>();

  constructor(config = loadFlowConfig(catalogYaml, policiesYaml)) {
    this.config = config;
    const { catalog, policies } = this.config;
    for (const [provider, services] of Object.entries(catalog.providers)) {
      if (!isProviderName(provider)) continue;
      for (const [service, definition] of Object.entries(services)) {
        const { capability } = definition;
        if (!isCapability(capability)) continue;
        for (const [profile, flow] of Object.entries(definition.flows)) {
          const id = `${provider}.${service}.${profile}`;
          const { issuer, mode, input } = catalog.profiles[profile];
          const state = this.effectiveState(id, policies.flows[id] ?? policies.defaults);
          const paths = Object.fromEntries(
            Object.entries(flow.paths ?? {}).map(([path]) => {
              const explicit = policies.flows[id]?.paths?.[path];
              const fallback = path.startsWith('new-')
                ? policies.defaults.paths.provisioning
                : state;
              const pathState = state.status === 'enabled' ? (explicit ?? fallback) : state;
              return [path, { status: pathState.status, reason: pathState.reason }];
            }),
          );
          this.definitions.set(id, {
            id,
            provider,
            capability,
            service,
            issuer,
            mode,
            paths,
            ...this.state(state),
            credential: 'direct',
            label: flow.label ?? describe(service),
            template: flow.binding,
            input: [...new Set([...input, ...(flow.extraInput ?? [])])],
            permissions: Object.keys(flow.permissions ?? {}),
            endpoint: flow.endpoint?.slice('POST '.length),
          });
        }
      }
    }
    for (const [id, flow] of Object.entries(catalog.otherFlows)) {
      this.definitions.set(id, {
        id,
        ...this.effectiveState(id, policies.flows[id] ?? policies.defaults),
        issuer: 'control',
        label: id === MCP_FLOW ? 'Remote MCP' : 'AI Inference',
        credential: flow.credential,
        input: flow.input,
        permissions: [],
        paths: {},
      });
    }
  }

  private state(state: FlowPolicyState): FlowPolicyState {
    return { status: state.status, reason: state.reason };
  }

  private effectiveState(id: string, state: FlowPolicyState): FlowPolicyState {
    if (CLOUDFLARE_ONLY_QA && id !== flowBindings.r2.id && state.status === 'enabled') {
      return {
        status: 'disabled',
        reason: 'Only the Cloudflare R2 Flow is available during local QA.',
      };
    }
    return this.state(state);
  }

  catalog(showFullCatalog = false): FlowCatalog {
    const flows = [...this.definitions.values()];
    return {
      revision: this.config.policies.policyRevision,
      flows:
        CLOUDFLARE_ONLY_QA && !showFullCatalog
          ? flows.filter(({ id }) => id === flowBindings.r2.id)
          : flows,
    };
  }

  id(template: FlowTemplate) {
    return flowBindings[template]?.id;
  }

  definition(template: FlowTemplate) {
    return this.byId(this.id(template));
  }

  byId(id: string) {
    return this.definitions.get(id);
  }

  status(id: string): FlowPolicyState {
    const retired =
      Object.hasOwn(this.config.policies.retired, id) && this.config.policies.retired[id];
    if (retired) return { status: 'retired', reason: retired.reason };
    return this.state(
      this.definitions.get(id) ?? {
        status: 'disabled',
        reason: 'This Flow is no longer available.',
      },
    );
  }

  requireEnabled(id: string, path?: string) {
    const state = this.status(id);
    if (state.status !== 'enabled')
      throw new ForbiddenException(state.reason ?? 'This Flow is disabled');
    if (path) {
      const availability = this.definitions.get(id)?.paths[path];
      if (availability?.status !== 'enabled') {
        throw new ForbiddenException(availability?.reason ?? 'This issuance path is disabled');
      }
    }
  }

  revision(id: string) {
    return `${id}@${this.config.policies.policyRevision}`;
  }

  route(template: GatewayOperation) {
    return this.asGateway(this.definition(template));
  }

  gateway(path: string) {
    const flow = [...this.definitions.values()].find((flow) => flow.endpoint === path);
    return this.asGateway(flow);
  }

  private asGateway(flow: FlowDefinition | undefined): GatewayFlow | undefined {
    if (
      (flow?.template === 'search' || flow?.template === 'documentation') &&
      flow.provider &&
      flow.capability &&
      flow.endpoint
    ) {
      return {
        ...flow,
        template: flow.template,
        provider: flow.provider,
        capability: flow.capability,
        endpoint: flow.endpoint,
      };
    }
  }

  permitsMcp(level: 'read' | 'write' | 'full', permission: string) {
    const flow = this.config.catalog.otherFlows[MCP_FLOW];
    return flow?.credential === 'oauth-grant' && flow.accessLevels[level].includes(permission);
  }
}
