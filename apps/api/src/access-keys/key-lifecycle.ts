import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { AccessKeySummary, McpAuthorization } from '@ostia/contracts';
import { FlowPolicy, MCP_FLOW } from '../flows/flow-policy';
import { Flows } from '../flows/flows';
import { ControlRecords } from '../operations/control-records';
import { AccessKeyStore } from './access-key-store';
import { R2Access, r2Endpoint } from './r2-access';

type Retirement = { retryAt: number; failed: boolean };
const retirementTable = 'key-retirements';

@Injectable()
export class KeyLifecycle {
  constructor(
    private readonly store: AccessKeyStore,
    private readonly flows: Flows,
    private readonly policy: FlowPolicy,
    private readonly records: ControlRecords,
    private readonly r2: R2Access,
  ) {}

  async list() {
    const keys = await this.store.listRecords();
    const retirements = this.hasRetirements()
      ? new Map(
          (await this.records.listAll<Retirement>(retirementTable)).map(({ key, value }) => [
            key,
            value,
          ]),
        )
      : new Map<string, Retirement>();
    return keys.map(({ key, providerToken }): AccessKeySummary => {
      const catalogId = this.catalogId(key);
      const policy = this.policy.status(catalogId);
      const definition = this.policy.byId(catalogId);
      const { provider, capability, service, endpoint } = definition ?? {};
      const retirement = key.type === 'r2' && !key.revokedAt && policy.status === 'retired';
      const connection: AccessKeySummary['connection'] =
        key.type === 'r2'
          ? providerToken && /^[a-f0-9]{32}$/iu.test(providerToken.accountId)
            ? {
                type: 'r2',
                endpoint: r2Endpoint(providerToken.accountId, key.jurisdiction),
                accountId: providerToken.accountId,
                accessKeyId: providerToken.tokenId,
                region: 'auto',
              }
            : undefined
          : endpoint
            ? { type: 'gateway', path: endpoint }
            : undefined;
      return {
        ...key,
        catalogId,
        policy,
        flowLabel: definition?.label ?? key.flowLabel,
        service:
          provider && capability && service ? { provider, capability, name: service } : undefined,
        connection,
        revocation: retirement
          ? retirements.get(key.id)?.failed
            ? 'failed-provider'
            : 'pending-provider'
          : undefined,
      };
    });
  }

  async revoke(id: string, scheduled = false) {
    const entry = await this.store.get(id);
    if (!entry) throw new NotFoundException('Access key no longer exists');
    if (entry.key.revokedAt) return;
    if (entry.key.type !== 'r2') {
      await this.store.revoke(id);
      return;
    }
    const retired = this.policy.status(this.catalogId(entry.key)).status === 'retired';
    const pending = retired ? await this.records.read<Retirement>(retirementTable, id) : undefined;
    if (pending && pending.value.retryAt > Date.now()) {
      if (scheduled) return;
      if (!pending.value.failed)
        throw new ConflictException('Provider revocation is already being attempted');
    }
    const version = pending?.version ?? 0;
    if (
      retired &&
      !(await this.records.write(retirementTable, id, version, {
        retryAt: Date.now() + 60_000,
        failed: false,
      }))
    ) {
      if (scheduled) return;
      throw new ConflictException('Provider revocation is already being attempted');
    }
    try {
      if (!entry.providerToken)
        throw new ConflictException('The provider token could not be identified');
      const flow = entry.key.flowId && (await this.flows.get(entry.key.flowId));
      const account = flow && flow.template === 'r2' ? flow.scope.account : entry.key.account;
      await this.r2.revoke(account, entry.providerToken.accountId, entry.providerToken.tokenId);
      await this.store.revoke(id);
    } catch (error) {
      if (retired) {
        await this.records.write(retirementTable, id, version + 1, {
          retryAt: Date.now() + 300_000,
          failed: true,
        });
      }
      throw error;
    }
  }

  async reconcileRetired() {
    if (!this.hasRetirements()) return;
    const keys = (await this.store.list()).filter(
      (key) => !key.revokedAt && this.policy.status(this.catalogId(key)).status === 'retired',
    );
    for (const key of keys.filter(({ type }) => type !== 'r2')) await this.revoke(key.id);
    const pending = new Map(
      (await this.records.listAll<Retirement>(retirementTable)).map(({ key, value }) => [
        key,
        value.retryAt,
      ]),
    );
    const ready = keys
      .filter(({ type, id }) => type === 'r2' && (pending.get(id) ?? 0) <= Date.now())
      .sort((a, b) => (pending.get(a.id) ?? 0) - (pending.get(b.id) ?? 0));
    await Promise.allSettled(ready.slice(0, 4).map(({ id }) => this.revoke(id, true)));
    if (this.policy.status(MCP_FLOW).status === 'retired') {
      const grants = await this.records.listAll<McpAuthorization>('mcp-authorizations');
      for (const { key, value, version } of grants) {
        if (!value.revokedAt) {
          await this.records.write('mcp-authorizations', key, version, {
            ...value,
            revokedAt: new Date().toISOString(),
          });
        }
      }
    }
  }

  private hasRetirements() {
    return Object.keys(this.policy.config.policies.retired).length > 0;
  }

  private catalogId(key: AccessKeySummary) {
    return key.catalogId ?? this.policy.id(key.type === 'r2' ? 'r2' : key.operation);
  }
}
