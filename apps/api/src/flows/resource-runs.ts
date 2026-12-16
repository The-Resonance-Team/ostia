import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AccessKeyIssued, FlowRun, ProvisionInput } from '@ostia/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { AccessKeyStore, type KeyRecord } from '../access-keys/access-key-store';
import { R2Access, type R2TokenIntent } from '../access-keys/r2-access';
import {
  decodeSecretDocument,
  encodeSecretDocument,
  masterKey,
  MIN_MASTER_KEY_LENGTH,
} from '../credentials/secret-document';
import { CredentialAdapters } from '../credentials/credential-adapters';
import { ControlRecords } from '../operations/control-records';
import { CapabilityAdapterRegistry } from '../providers/capability-adapter-registry';
import { Router } from '../routing/router';
import { Flows } from './flows';
import { FlowPolicy } from './flow-policy';

type Scope = FlowRun['request'];
type R2Key = Extract<KeyRecord['key'], { type: 'r2' }>;
type R2Secret = Extract<AccessKeyIssued['credentials'], { type: 'r2' }>;
type RunInput = {
  scope: Scope;
  options?: ProvisionInput['options'];
  credential?: { label?: string; permission: 'read' | 'read-write'; expiresAt: string };
};
type StoredRun = {
  run: FlowRun;
  fingerprint: string;
  claim: string;
  options?: ProvisionInput['options'];
  token?: KeyRecord['providerToken'];
  pendingToken?: R2TokenIntent;
  target?: string;
  lastWrite?: number;
  rotatingUntil?: number;
  receipt?: string;
  pickedUp?: boolean;
  plannedKeyId?: string;
};
type RunClaim = { owner: string | null; runKey?: string };
const releasesClaim = ({ status }: FlowRun) =>
  status !== 'running' && status !== 'rollback-pending';
const pickupMs = 5 * 60_000;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

@Injectable()
export class ResourceRuns {
  constructor(
    private readonly records: ControlRecords,
    private readonly flows: Flows,
    private readonly adapters: CapabilityAdapterRegistry,
    private readonly router: Router,
    private readonly r2: R2Access,
    private readonly keys: AccessKeyStore,
    private readonly credentials: CredentialAdapters,
    private readonly policy: FlowPolicy,
  ) {}

  async list(flow: string) {
    await this.flows.get(flow);
    const rows = await this.records.listAll<StoredRun>('runs', `run:${flow}:`);
    const runs = await Promise.all(rows.map(({ value }) => this.resolveRun(value)));
    return runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async get(flow: string, id: string) {
    return this.resolveRun((await this.entry(flow, id)).value);
  }

  private async resolveRun({ run, plannedKeyId }: StoredRun): Promise<FlowRun> {
    if (run.kind !== 'key-issuance' || run.status !== 'running' || !plannedKeyId) return run;
    const entry = await this.keys.get(plannedKeyId);
    return entry
      ? {
          ...run,
          status: 'completed',
          keyId: plannedKeyId,
          steps: [{ stage: 'Access key', outcome: 'Registered' }],
        }
      : run;
  }

  r2ProvisionConfigured(account: string) {
    const adapter = this.adapters.find('cloudflare', 'storage');
    return Boolean(
      this.policy.definition('r2')?.paths['new-bucket']?.status === 'enabled' &&
      this.encryption() &&
      adapter?.isConfigured?.(account) &&
      adapter.provisionConfigured?.(account) !== false &&
      adapter.provisionKinds?.some(({ kind }) => kind === 'r2-bucket'),
    );
  }

  async r2ProvisionReady(account: string) {
    if (!this.r2ProvisionConfigured(account)) return false;
    const preview = await this.router.preview({
      operation: 'create',
      provider: 'cloudflare',
      capability: 'storage',
      account,
      kind: 'r2-bucket',
    });
    return preview.candidates.some(
      (candidate) =>
        candidate.provider === 'cloudflare' &&
        candidate.account === account &&
        candidate.status === 'selected',
    );
  }

  async launch(flowId: string, requestId: string, input: RunInput) {
    const id = hash([flowId, requestId]).slice(0, 32);
    const storageKey = `run:${flowId}:${id}`;
    const fingerprint = hash(input);
    const prior = await this.records.read<StoredRun>('runs', storageKey);
    if (prior) {
      if (prior.value.fingerprint !== fingerprint)
        throw new ConflictException('Idempotency key was used for another request');
      if (releasesClaim(prior.value.run)) await this.unlock(prior.value);
      return prior.value.run;
    }
    const { scope, options, credential } = input;
    const adapter = scope.provider && this.adapters.find(scope.provider, scope.capability);
    const kind = adapter && adapter.provisionKinds?.find((item) => item.kind === scope.kind);
    if (
      !scope.provider ||
      !scope.account ||
      !kind ||
      !adapter ||
      !adapter.isConfigured?.(scope.account) ||
      adapter.provisionConfigured?.(scope.account) === false
    )
      throw new BadRequestException('Select a configured account supporting this resource kind');
    const { scope: bound, catalogId, revision } = await this.flows.resource(flowId);
    this.policy.requireEnabled(catalogId, scope.operation === 'create' ? 'new-bucket' : undefined);
    if (
      scope.provider !== bound.provider ||
      scope.account !== bound.account ||
      scope.capability !== 'storage' ||
      scope.kind !== 'r2-bucket' ||
      scope.name !== bound.bucket ||
      this.flows.r2AccountId(bound.account) !== bound.providerAccountId ||
      (options?.jurisdiction ?? 'default') !== bound.jurisdiction
    )
      throw new BadRequestException('This operation is outside the Flow resource');
    const encryption = this.encryption();
    if (
      credential &&
      (!encryption ||
        !this.policy.definition('r2')?.permissions.includes(credential.permission) ||
        scope.operation !== 'create' ||
        scope.provider !== 'cloudflare' ||
        scope.kind !== 'r2-bucket' ||
        !/^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/.test(scope.name))
    )
      throw new BadRequestException('This resource has no configured native credential issuer');
    const target = this.identity(scope);
    const claim = `claim:${hash([target, scope.kind, scope.name, options?.jurisdiction ?? 'default'])}`;
    const run: FlowRun = {
      id,
      flow: flowId,
      revision,
      request: scope,
      status: 'running',
      createdAt: new Date().toISOString(),
      steps: [],
    };
    const value: StoredRun = { run, claim, fingerprint, options, target, lastWrite: Date.now() };
    let version = 1;
    if (!(await this.records.write('runs', storageKey, 0, value))) {
      const replay = await this.entry(flowId, id);
      if (replay.value.fingerprint !== fingerprint)
        throw new ConflictException('Idempotency key was used for another request');
      return replay.value.run;
    }
    const save = async () => {
      value.lastWrite = Date.now();
      if (!(await this.records.write('runs', storageKey, version, value)))
        throw new ConflictException('Run has changed');
      version++;
    };
    const lock = await this.records.read<RunClaim>('runs', claim);
    const owner =
      lock?.value.runKey && (await this.records.read<StoredRun>('runs', lock.value.runKey));
    if (
      (lock?.value.owner && (!owner || !releasesClaim(owner.value.run))) ||
      !(await this.records.write('runs', claim, lock?.version ?? 0, {
        owner: id,
        runKey: storageKey,
      }))
    ) {
      run.status = 'failed';
      run.steps = [{ stage: 'Ownership', outcome: 'Another Run owns this resource operation' }];
      await save();
      return run;
    }
    let dispatched = false;
    try {
      if (scope.operation === 'create') {
        const inventory = await adapter.inventory(scope.account);
        const existing = inventory.resources.find(
          (resource) =>
            resource.kind === kind.inventoryKind &&
            (resource.id === scope.name || resource.name === scope.name),
        );
        if (existing) throw new ConflictException('Resource already exists in this account');
      }
      const result = await this.router.provision(
        scope.capability,
        {
          action: scope.operation === 'destroy' ? 'destroy' : 'create',
          kind: kind.kind,
          name: scope.name,
          options,
        },
        scope.provider,
        scope.account,
        async () => {
          if (this.identity(scope) !== target)
            throw new ConflictException('Provider account changed during this Run');
          run.steps = [...run.steps, { stage: 'Provider write', outcome: 'Started' }];
          await save();
          if (this.flows.r2AccountId(bound.account) !== bound.providerAccountId)
            throw new ConflictException('The original Cloudflare account is unavailable');
          dispatched = true;
        },
      );
      if (result.outcome !== 'sent' || !result.detail || typeof result.detail === 'string') {
        run.status = dispatched ? 'rollback-pending' : 'failed';
        run.steps = [
          ...run.steps,
          { stage: 'Route decision', outcome: result.outcome, decisionId: result.id },
        ];
      } else {
        run.resource = result.detail;
        run.steps = [
          ...run.steps,
          { stage: 'Resource', outcome: 'Confirmed', decisionId: result.id },
        ];
        await save();
        if (credential && encryption) {
          const jurisdiction = (options?.jurisdiction ?? 'default') as R2Key['jurisdiction'];
          const key: R2Key = {
            id: randomUUID(),
            type: 'r2',
            flowId,
            catalogId,
            label: credential.label ?? scope.name,
            account: scope.account,
            bucket: result.detail.name,
            jurisdiction,
            permission: credential.permission,
            expiresAt: credential.expiresAt,
            createdAt: run.createdAt,
            revokedAt: null,
          };
          run.keyId = key.id;
          if (this.identity(scope) !== target)
            throw new ConflictException('Provider account changed during this Run');
          const secret = await this.r2.issue(
            key,
            `Control Flow ${run.id}`,
            async (intent) => {
              value.pendingToken = intent;
              await save();
            },
            bound.providerAccountId,
          );
          value.token = { accountId: secret.accountId, tokenId: secret.accessKeyId };
          value.pendingToken = undefined;
          await save();
          await this.keys.insert({ key, providerToken: value.token }, null);
          value.receipt = encodeSecretDocument(secret, encryption);
          run.pickupExpires = new Date(Date.now() + pickupMs).toISOString();
          run.steps = [...run.steps, { stage: 'Access key', outcome: 'Registered' }];
        }
        run.status = 'completed';
      }
      await save();
    } catch {
      const recorded = await this.entry(flowId, id);
      if (recorded.value.run.status === 'completed' || recorded.version > version)
        return recorded.value.run;
      version = recorded.version;
      run.status = dispatched ? 'rollback-pending' : 'failed';
      run.steps = [
        ...run.steps,
        { stage: 'Execution', outcome: dispatched ? 'Needs recovery' : 'Preflight failed' },
      ];
      value.receipt = undefined;
      run.pickupExpires = undefined;
      await save();
      if (run.resource || value.pendingToken) await this.compensate(value, save);
    } finally {
      if (releasesClaim(run)) await this.unlock(value).catch(() => undefined);
    }
    return run;
  }

  async rollback(flow: string, id: string) {
    await this.flows.resource(flow);
    const stored = await this.entry(flow, id);
    const value = stored.value;
    if (value.run.kind === 'key-issuance')
      throw new ConflictException('Manage this key from API Keys');
    const interrupted =
      value.run.request.operation !== 'act' &&
      value.run.status === 'running' &&
      (value.lastWrite ?? Date.parse(value.run.createdAt)) <= Date.now() - 300_000;
    if (value.run.status !== 'rollback-pending' && !interrupted) {
      if (releasesClaim(value.run)) await this.unlock(value);
      return value.run;
    }
    let version = stored.version;
    // Acquire the recovery step by version before either worker issues a provider delete.
    value.run.status = 'running';
    value.lastWrite = Date.now();
    if (!(await this.records.write('runs', stored.key, version++, value)))
      throw new ConflictException('Run is already being reconciled');
    try {
      await this.compensate(value, async () => {
        value.lastWrite = Date.now();
        if (!(await this.records.write('runs', stored.key, version++, value)))
          throw new ConflictException('Run changed during rollback');
      });
    } finally {
      if ((await this.entry(flow, id)).value.run.status === 'rolled-back') await this.unlock(value);
    }
    return value.run;
  }

  private async compensate(value: StoredRun, save: () => Promise<void>) {
    const { run } = value;
    const { provider, account, capability } = run.request;
    try {
      if (!provider || !account || !value.target || this.identity(run.request) !== value.target)
        throw new Error('Original provider account must be connected to reconcile this Run');
      if (!run.resource || run.resource.action !== 'create') {
        if (!run.steps.some(({ stage }) => stage === 'Provider write')) {
          run.status = 'rolled-back';
          await save();
          return;
        }
        throw new Error('The provider did not confirm ownership of the resource');
      }
      if (value.pendingToken) {
        const token = await this.r2.recoverToken(account, value.pendingToken);
        if (!token) throw new Error('Provider token issuance could not be verified');
        value.token = token;
        value.pendingToken = undefined;
        await save();
      }
      if (value.token) {
        await this.r2.revoke(account, value.token.accountId, value.token.tokenId);
        if (run.keyId) await this.keys.revoke(run.keyId);
        value.token = undefined;
        await save();
      }
      const report = await this.router.provision(
        capability,
        {
          action: 'destroy',
          kind: run.resource.kind,
          name: run.resource.resourceId ?? run.resource.name,
          options: value.options,
        },
        provider,
        account,
      );
      run.steps = [
        ...run.steps,
        { stage: 'Compensation', outcome: report.outcome, decisionId: report.id },
      ];
      run.status = report.outcome === 'sent' ? 'rolled-back' : 'rollback-pending';
    } catch {
      run.status = 'rollback-pending';
    }
    await save();
  }

  async pickup(flow: string, id: string) {
    const { catalogId } = await this.flows.resource(flow);
    this.policy.requireEnabled(catalogId);
    const entry = await this.entry(flow, id);
    const { run, receipt, pickedUp } = entry.value;
    const key = this.encryption();
    if (
      !key ||
      run.status !== 'completed' ||
      !receipt ||
      pickedUp ||
      Date.parse(run.pickupExpires ?? '') <= Date.now()
    )
      throw new ConflictException(
        'The secret is unavailable. Rotate the key to issue a new receipt.',
      );
    const credentials = decodeSecretDocument(receipt, key) as R2Secret;
    if (
      !(await this.records.write('runs', entry.key, entry.version, {
        ...entry.value,
        receipt: undefined,
        pickedUp: true,
      }))
    )
      throw new ConflictException('This receipt has already been consumed');
    return credentials;
  }

  async rotate(flow: string, id: string) {
    const { catalogId, scope } = await this.flows.resource(flow);
    this.policy.requireEnabled(catalogId);
    const entry = await this.entry(flow, id);
    const { run, token } = entry.value;
    const encryption = this.encryption();
    const key = run.keyId ? (await this.keys.get(run.keyId))?.key : null;
    if (
      run.status !== 'completed' ||
      !token ||
      !encryption ||
      (entry.value.rotatingUntil ?? 0) > Date.now() ||
      key?.type !== 'r2' ||
      !this.policy.definition('r2')?.permissions.includes(key.permission) ||
      key.revokedAt ||
      Date.parse(key.expiresAt) <= Date.now()
    )
      throw new ConflictException('This Run has no active provider key to rotate');
    if (
      !(await this.records.write('runs', entry.key, entry.version, {
        ...entry.value,
        receipt: undefined,
        pickedUp: true,
        rotatingUntil: Date.now() + 30_000,
        run: { ...run, pickupExpires: undefined },
      }))
    )
      throw new ConflictException('The credential changed. Reload this Run.');
    const secret = await this.r2.roll(
      { ...key, account: scope.account },
      token.accountId,
      token.tokenId,
    );
    run.pickupExpires = new Date(Date.now() + pickupMs).toISOString();
    if (
      !(await this.records.write('runs', entry.key, entry.version + 1, {
        ...entry.value,
        run,
        receipt: encodeSecretDocument(secret, encryption),
        pickedUp: false,
        rotatingUntil: undefined,
      }))
    )
      throw new ConflictException('The credential changed. Reload and rotate again.');
    return run;
  }

  private identity(scope: Scope) {
    const { provider, capability, account } = scope;
    if (!provider || !account) throw new BadRequestException('Provider account is required');
    const fields = this.credentials.get(provider, capability, account);
    const parts =
      provider === 'cloudflare'
        ? [fields.cloudflareAccountId]
        : provider === 'supabase'
          ? [fields.supabaseProjectRef]
          : provider === 'oracle-cloud'
            ? [
                fields.oracleOcid,
                fields.oracleRegion || process.env.ORACLE_REGION,
                fields.oracleCompartmentOcid ||
                  process.env.ORACLE_COMPARTMENT_OCID ||
                  fields.oracleOcid,
              ]
            : Object.entries(fields).sort();
    if (!parts[0]) throw new BadRequestException('Provider account identity could not be verified');
    return hash([provider, parts]);
  }

  private encryption() {
    const key = masterKey() ?? process.env.CONTROL_STATE_ENCRYPTION_KEY;
    return key && key.length >= MIN_MASTER_KEY_LENGTH ? key : undefined;
  }

  private async entry(flow: string, id: string) {
    const entry = await this.records.read<StoredRun>('runs', `run:${flow}:${id}`);
    if (!entry) throw new NotFoundException('Run not found');
    return entry;
  }

  private async unlock(value: StoredRun) {
    const entry = await this.records.read<RunClaim>('runs', value.claim);
    if (entry?.value.owner === value.run.id)
      await this.records.write('runs', value.claim, entry.version, { owner: null });
  }
}
