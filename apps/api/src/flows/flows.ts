import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  AccessKeyCreate,
  AccessKeyIssued,
  ActRouteResult,
  ControlFlow,
  FlowRun,
} from '@ostia/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { ControlRecords } from '../operations/control-records';
import { CredentialAdapters } from '../credentials/credential-adapters';
import { FlowPolicy, type GatewayFlow } from './flow-policy';

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

@Injectable()
export class Flows {
  constructor(
    private readonly records: ControlRecords,
    private readonly credentials: CredentialAdapters,
    private readonly policy: FlowPolicy,
  ) {}

  async list() {
    return (await this.records.listAll<ControlFlow>('flow-instances'))
      .map(({ value }) => this.resolve(value))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async get(id: string) {
    const entry = await this.records.read<ControlFlow>('flow-instances', id);
    if (!entry) throw new NotFoundException('Flow not found');
    return this.resolve(entry.value);
  }

  async create(input: AccessKeyCreate, id: string = randomUUID(), providerAccountId?: string) {
    const catalogId = this.policy.id(input.type === 'r2' ? 'r2' : input.operation);
    const common = { id, catalogId, label: input.label, createdAt: new Date().toISOString() };
    const flow: ControlFlow =
      input.type === 'r2'
        ? {
            ...common,
            template: 'r2',
            scope: {
              provider: 'cloudflare',
              account: input.account,
              accountId: this.credentials.accountIdentity('cloudflare', input.account),
              providerAccountId: providerAccountId ?? this.r2AccountId(input.account),
              bucket: input.bucket,
              jurisdiction: input.jurisdiction,
            },
          }
        : {
            ...common,
            template: input.operation,
            scope: {
              accounts: input.accounts.map(({ provider, account }) => ({
                provider,
                account,
                accountId: this.credentials.accountIdentity(provider, account),
              })),
              allAccounts: input.allAccounts === true,
            },
          };
    if (await this.records.write('flow-instances', id, 0, flow)) return flow;
    const existing = await this.get(id);
    if (existing.template !== flow.template || this.sameScope(existing, flow) === false)
      throw new ConflictException('Flow identity is already assigned to a different scope');
    return existing;
  }

  private sameScope(a: ControlFlow, b: ControlFlow) {
    if (a.template !== 'r2' && b.template !== 'r2') {
      const ids = (flow: typeof a) =>
        flow.scope.accounts
          .map(({ provider, accountId }) => JSON.stringify([provider, accountId]))
          .sort();
      return (
        a.scope.allAccounts === b.scope.allAccounts &&
        JSON.stringify(ids(a)) === JSON.stringify(ids(b))
      );
    }
    return (
      a.template === 'r2' &&
      b.template === 'r2' &&
      a.scope.accountId === b.scope.accountId &&
      a.scope.providerAccountId === b.scope.providerAccountId &&
      a.scope.bucket === b.scope.bucket &&
      a.scope.jurisdiction === b.scope.jurisdiction
    );
  }

  private resolve(flow: ControlFlow): ControlFlow {
    const catalogId = flow.catalogId ?? this.policy.id(flow.template);
    const definition = this.policy.definition(flow.template);
    const details = {
      catalogId,
      flowLabel: definition?.label,
      policy: this.policy.status(catalogId),
      service:
        definition?.provider && definition.capability
          ? { provider: definition.provider, capability: definition.capability }
          : undefined,
    };
    const accountName = (
      provider: Parameters<CredentialAdapters['accounts']>[0],
      accountId: string,
    ) =>
      this.credentials
        .accounts(provider)
        .find((account) => this.credentials.accountIdentity(provider, account) === accountId);
    if (flow.template === 'r2') {
      const account = accountName(flow.scope.provider, flow.scope.accountId);
      const current =
        account && this.credentials.isConfigured('cloudflare', 'storage', account)
          ? this.credentials.get('cloudflare', 'storage', account).cloudflareAccountId
          : undefined;
      return {
        ...flow,
        ...details,
        scope: {
          ...flow.scope,
          account: account ?? flow.scope.account,
          unavailable: !current || current.toLowerCase() !== flow.scope.providerAccountId,
        },
      };
    }
    return {
      ...flow,
      ...details,
      scope: {
        ...flow.scope,
        accounts: flow.scope.accounts.map((entry) => {
          const account = accountName(entry.provider, entry.accountId);
          return { ...entry, account: account ?? entry.account, unavailable: !account };
        }),
      },
    };
  }

  async issueKey(
    flow: ControlFlow,
    input: AccessKeyCreate,
    operationId: string | undefined,
    issue: (keyId: string) => Promise<AccessKeyIssued>,
  ): Promise<AccessKeyIssued> {
    const catalogId = flow.catalogId ?? this.policy.id(flow.template);
    const definition = this.policy.byId(catalogId);
    if (!definition?.provider || !definition.capability)
      throw new BadRequestException('Choose a Flow with an access key issuer');
    const id = operationId ? hash([flow.id, operationId]).slice(0, 32) : randomUUID();
    const storageKey = `run:${flow.id}:${id}`;
    const run: FlowRun = {
      id,
      flow: flow.id,
      kind: 'key-issuance',
      revision: this.policy.revision(catalogId),
      request: {
        name: input.label,
        provider: definition.provider,
        capability: definition.capability,
        operation: 'act',
        ...(input.type === 'r2' && { account: input.account }),
      },
      status: 'running',
      createdAt: new Date().toISOString(),
      steps: [{ stage: 'Access key', outcome: 'Issuing' }],
    };
    const value = { run, fingerprint: hash(input), plannedKeyId: randomUUID() };
    if (!(await this.records.write('runs', storageKey, 0, value))) {
      const prior = await this.records.read<typeof value>('runs', storageKey);
      throw new ConflictException({
        message:
          prior?.value.fingerprint === value.fingerprint
            ? 'This issuance was already started. Open the Flow to check its Run or rotate the issued key.'
            : 'This idempotency key was used for another issuance',
        flowId: flow.id,
        runId: id,
      });
    }
    let result: AccessKeyIssued;
    try {
      result = await issue(value.plannedKeyId);
    } catch (error) {
      run.status = 'failed';
      run.steps = [{ stage: 'Access key', outcome: 'Issuance failed' }];
      await this.records.write('runs', storageKey, 1, value).catch(() => false);
      throw error;
    }
    run.status = 'completed';
    run.keyId = result.key.id;
    run.steps = [{ stage: 'Access key', outcome: 'Registered' }];
    // The key record is already committed. Run reads can recover this outcome
    // if the audit update times out, while the caller still receives the secret.
    await this.records.write('runs', storageKey, 1, value).catch(() => false);
    return { ...result, runId: id };
  }

  async recordSearch(flow: string, definition: GatewayFlow, result: ActRouteResult) {
    const run: FlowRun = {
      id: result.requestId ?? randomUUID(),
      flow,
      revision: this.policy.revision(definition.id),
      request: {
        provider: result.provider ?? undefined,
        account: result.account ?? undefined,
        capability: definition.capability,
        operation: 'act',
        name: definition.label,
      },
      status: result.outcome === 'failed' ? 'failed' : 'completed',
      createdAt: result.createdAt,
      steps: [{ stage: 'Search', outcome: result.outcome, decisionId: result.id }],
    };
    await this.records.write('runs', `run:${flow}:${run.id}`, 0, { run });
    return run.id;
  }

  r2AccountId(account: string) {
    if (
      !this.credentials.accounts('cloudflare').includes(account) ||
      !this.credentials.isConfigured('cloudflare', 'storage', account)
    )
      throw new BadRequestException('Connect Cloudflare R2 for this account first');
    const id = this.credentials.get('cloudflare', 'storage', account).cloudflareAccountId;
    if (!/^[a-f0-9]{32}$/iu.test(id))
      throw new BadRequestException('Cloudflare Account ID is invalid');
    return id.toLowerCase();
  }

  async resource(id: string) {
    const flow = await this.get(id);
    if (flow.template !== 'r2' || flow.scope.unavailable)
      throw new ConflictException('This Flow has no configured resource');
    const catalogId = flow.catalogId ?? this.policy.id('r2');
    return { scope: flow.scope, catalogId, revision: this.policy.revision(catalogId) };
  }
}
