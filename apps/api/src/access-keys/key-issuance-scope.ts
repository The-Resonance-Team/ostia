import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  AccessKeyAccount,
  AccessKeyIssuanceOptions,
  ControlFlow,
  FlowDefinition,
  KeyAccountScope,
} from '@ostia/contracts';
import { CredentialAdapters } from '../credentials/credential-adapters';
import { FlowPolicy, type GatewayFlow } from '../flows/flow-policy';
import { Flows } from '../flows/flows';
import { ResourceRuns } from '../flows/resource-runs';
import { CapabilityAdapterRegistry } from '../providers/capability-adapter-registry';
import { isRecord } from '../record';

@Injectable()
export class KeyIssuanceScope {
  constructor(
    private readonly policy: FlowPolicy,
    private readonly flows: Flows,
    private readonly runs: ResourceRuns,
    private readonly credentials: CredentialAdapters,
    private readonly registry: CapabilityAdapterRegistry,
  ) {}

  async options(catalogId: unknown, flowId: unknown): Promise<AccessKeyIssuanceOptions> {
    const flow = await this.instance(flowId);
    if (catalogId !== undefined && typeof catalogId !== 'string')
      throw new BadRequestException('Choose a catalog Flow');
    if (flow && catalogId !== undefined && flow.catalogId !== catalogId)
      throw new BadRequestException('Choose a matching Flow');
    const id = flow?.catalogId ?? catalogId;
    if (typeof id !== 'string') throw new BadRequestException('Choose a catalog Flow');
    const definition = this.policy.byId(id);
    if (!definition?.template || definition.credential !== 'direct')
      throw new NotFoundException(this.policy.status(id).reason ?? 'This Flow cannot issue keys');
    const state = this.policy.status(id);
    const accounts = state.status === 'enabled' ? await this.accounts(definition) : [];
    return {
      definition: { ...definition, ...state },
      accounts,
      flow,
      blocker:
        state.status !== 'enabled'
          ? (state.reason ?? 'This Flow is disabled')
          : this.connectionBlocker(definition, accounts, flow),
    };
  }

  async normalize(input: unknown): Promise<unknown> {
    if (!isRecord(input) || input.type !== undefined) {
      if (isRecord(input) && input.scope !== undefined)
        throw new BadRequestException('Choose an issuance scope once');
      return input;
    }
    if (typeof input.catalogId !== 'string') throw new BadRequestException('Choose a catalog Flow');
    if (input.flowId !== undefined && input.scope !== undefined)
      throw new BadRequestException('This Flow already has an approved scope');

    const { definition, flow, accounts, blocker } = await this.options(
      input.catalogId,
      input.flowId,
    );
    this.policy.requireEnabled(definition.id);
    const scope = isRecord(input.scope) ? input.scope : undefined;
    const path = flow?.template === 'r2' ? 'existing-bucket' : scope?.path;
    if (definition.template === 'r2') {
      if (path !== 'existing-bucket' && path !== 'new-bucket')
        throw new BadRequestException('Choose a bucket issuance path');
      this.policy.requireEnabled(definition.id, path);
    }
    if (blocker) throw new ConflictException(blocker);
    const common = {
      label: input.label,
      expiresAt: input.expiresAt,
      catalogId: definition.id,
      flowId: flow?.id,
    };
    if (definition.template === 'r2') {
      if (flow?.template === 'r2')
        return {
          ...common,
          type: 'r2',
          account: flow.scope.account,
          bucket: flow.scope.bucket,
          jurisdiction: flow.scope.jurisdiction,
          permission: input.permission,
        };
      const account = accounts.find(({ id }) => id === scope?.accountId);
      if (!account) throw new ConflictException('Choose a connected Cloudflare R2 account');
      if (path === 'new-bucket' && !this.runs.r2ProvisionConfigured(account.account))
        throw new ConflictException('This account cannot create a bucket with a key');
      return {
        ...common,
        type: 'r2',
        account: account.account,
        bucket: scope?.bucket,
        jurisdiction: scope?.jurisdiction,
        permission: input.permission,
        ...(path === 'new-bucket' && { createBucket: true }),
      };
    }

    const provider = definition.provider;
    if (!provider || input.permission !== undefined)
      throw new BadRequestException('Choose the account scope for this Search Flow');
    const requested =
      flow && flow.template !== 'r2'
        ? flow.scope.allAccounts
          ? 'all'
          : flow.scope.accounts.map(({ accountId }) => accountId)
        : scope?.accounts;
    if (requested === 'all')
      return {
        ...common,
        type: 'gateway',
        operation: definition.template,
        accounts: [],
        allAccounts: true,
      };
    if (!Array.isArray(requested) || requested.length < 1 || requested.length > 25)
      throw new BadRequestException('Choose one to 25 accounts or Full accounts');
    const selected = requested.map((id: unknown) => {
      const account = accounts.find((entry) => entry.id === id);
      if (!account) throw new ConflictException('An approved account is no longer connected');
      return { provider, account: account.account };
    });
    return { ...common, type: 'gateway', operation: definition.template, accounts: selected };
  }

  identity(route: GatewayFlow, { provider, account }: KeyAccountScope) {
    if (
      provider === route.provider &&
      this.registry.find(provider, route.capability)?.act &&
      this.credentials.accounts(provider).includes(account) &&
      this.credentials.isConfigured(provider, route.capability, account)
    )
      return this.credentials.accountIdentity(provider, account);
  }

  private async instance(flowId: unknown) {
    if (flowId === undefined) return undefined;
    if (typeof flowId !== 'string' || !/^[a-f0-9-]{36}$/u.test(flowId))
      throw new BadRequestException('Choose a valid Flow instance');
    return this.flows.get(flowId);
  }

  private async accounts(definition: FlowDefinition): Promise<AccessKeyAccount[]> {
    const { provider, template } = definition;
    if (!provider || !template) return [];
    if (template === 'r2') {
      const connected = this.credentials.accounts(provider).flatMap((account) => {
        if (!this.credentials.isConfigured(provider, 'storage', account)) return [];
        const { cloudflareAccountId } = this.credentials.get(provider, 'storage', account);
        if (!/^[a-f0-9]{32}$/iu.test(cloudflareAccountId)) return [];
        return [
          {
            id: this.credentials.accountIdentity(provider, account),
            account,
          },
        ];
      });
      return Promise.all(
        connected.map(async (entry) => ({
          ...entry,
          canCreateBucket: await this.runs.r2ProvisionReady(entry.account),
        })),
      );
    }
    const route = this.policy.route(template);
    return route
      ? this.credentials.accounts(provider).flatMap((account) => {
          const id = this.identity(route, { provider, account });
          return id ? [{ id, account }] : [];
        })
      : [];
  }

  private connectionBlocker(
    definition: FlowDefinition,
    accounts: AccessKeyAccount[],
    flow?: ControlFlow,
  ) {
    if (
      flow?.template === 'r2' &&
      (flow.scope.unavailable || !accounts.some(({ id }) => id === flow.scope.accountId))
    )
      return 'Reconnect the original Cloudflare account to issue a key for this Flow';
    if (
      flow &&
      flow.template !== 'r2' &&
      !flow.scope.allAccounts &&
      flow.scope.accounts.some(({ accountId }) => !accounts.some(({ id }) => id === accountId))
    )
      return 'Reconnect the approved accounts before issuing a key for this Flow';
    if (accounts.length === 0)
      return definition.template === 'r2'
        ? 'Connect a Cloudflare R2 account to issue a key'
        : 'Connect an account for this Search Flow to issue a key';
  }
}
