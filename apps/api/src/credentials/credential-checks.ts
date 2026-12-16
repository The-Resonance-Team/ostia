import { HttpException, HttpStatus, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { CredentialVerification, CredentialVerificationHistory } from '@ostia/contracts';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { dataFile } from '../data-dir';
import { PROVIDER_NAMES, type ProviderName } from '../providers/provider';
import { CapabilityAdapterRegistry } from '../providers/capability-adapter-registry';
import type { InventoryReport } from '../providers/capability-adapter';
import { masterKey } from './secret-document';
import { ControlRecords } from '../operations/control-records';
import { CredentialAdapters } from './credential-adapters';
import { cloudflareCredentialFields } from './cloudflare-auth';

type Scope = Omit<CredentialVerificationHistory, 'history'>;
type Checked = CredentialVerification & { id: string; fingerprint: string | null };
type History = Scope & { identity?: string; history: Checked[] };
type Snapshot = { scope: Scope; identity: string; fingerprint: string | null };
const MANUAL_COOLDOWN_MS = 60_000;
const CHECK_TIMEOUT_MS = 12_000;
const CHECK_CONCURRENCY = 4;

function accessRejection(error: unknown): 401 | 403 | undefined {
  const { status, message } = (error ?? {}) as { status?: number; message?: string };
  if (status === 401 || status === 403) return status;
  const code = /(?:\bfailed with |\bHTTP |\()(401|403)\b/u.exec(message ?? '')?.[1];
  return code === '401' ? 401 : code === '403' ? 403 : undefined;
}

function outcome(state: CredentialVerification['state'], message: string): CredentialVerification {
  return { state, message, checkedAt: new Date().toISOString() };
}

function rejected(code: 401 | 403, action: string, error: unknown) {
  if (
    code === 403 &&
    error instanceof Error &&
    /IP address .* is not allowed to access this resource/u.test(error.message)
  )
    return outcome('rejected', 'The provider’s API access list blocks this server (403).');
  return outcome(
    'rejected',
    code === 401
      ? `The provider did not accept authentication for ${action} (401).`
      : `The provider denied permission for ${action} (403).`,
  );
}

function readOutcome(report: InventoryReport) {
  return outcome(
    'verified',
    report.warnings?.length
      ? 'The provider accepted the read, but some inventory was unavailable.'
      : 'The provider accepted the read-only inventory request.',
  );
}

@Injectable()
export class CredentialChecks {
  constructor(
    private readonly records: ControlRecords,
    private readonly credentials: CredentialAdapters,
    private readonly capabilities: CapabilityAdapterRegistry,
  ) {}

  capture(scope: Scope): Snapshot {
    return {
      scope,
      identity: this.credentials.accountIdentity(scope.provider, scope.account),
      fingerprint: this.fingerprint(scope),
    };
  }

  tryCapture(scope: Scope) {
    try {
      return this.capture(scope);
    } catch {
      return undefined;
    }
  }

  private fingerprint({ provider, capability, account }: Scope) {
    if (!this.credentials.isConfigured(provider, capability, account)) return null;
    const fields = this.credentials.get(provider, capability, account);
    return createHmac('sha256', this.signingKey())
      .update(
        JSON.stringify([
          provider,
          capability,
          this.credentials.accountIdentity(provider, account),
          (provider === 'cloudflare'
            ? cloudflareCredentialFields(fields)
            : Object.entries(fields)
          ).sort(),
        ]),
      )
      .digest('hex');
  }

  private signingKey() {
    const master = masterKey() ?? process.env.CONTROL_STATE_ENCRYPTION_KEY;
    if (master) return master;
    const path = dataFile('credential-checks.key');
    let key: Buffer;
    try {
      key = readFileSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      mkdirSync(dirname(path), { recursive: true });
      try {
        writeFileSync(path, randomBytes(32), { flag: 'wx', mode: 0o600 });
      } catch (writeError) {
        if ((writeError as NodeJS.ErrnoException).code !== 'EEXIST') throw writeError;
      }
      key = readFileSync(path);
    }
    if (key.length !== 32)
      throw new ServiceUnavailableException('Credential checks signing key is invalid');
    return key;
  }

  private async record(
    { scope, identity, fingerprint }: Snapshot,
    result: CredentialVerification,
    changesOnly = false,
  ) {
    const entry = { ...result, fingerprint, id: randomUUID() };
    const key = JSON.stringify([scope.provider, identity, scope.capability]);
    for (let attempt = 0; attempt < 8; attempt++) {
      const row = await this.records.read<History>('credential-checks', key);
      const latest = row?.value.history.find((check) => check.fingerprint === fingerprint);
      if (changesOnly && latest?.state === result.state && latest.message === result.message)
        return result;
      if (
        await this.records.write('credential-checks', key, row?.version ?? 0, {
          ...scope,
          identity,
          history: [entry, ...(row?.value.history ?? [])]
            .toSorted((a, b) => b.checkedAt.localeCompare(a.checkedAt))
            .slice(0, 12),
        })
      )
        return result;
    }
    throw new ServiceUnavailableException('Credential check history could not be saved');
  }

  private async verify(scope: Scope): Promise<CredentialVerification> {
    const adapter = this.capabilities.find(scope.provider, scope.capability);
    if (!adapter) return outcome('unsupported', 'This provider has no adapter for this service.');
    if (
      !(
        adapter.isConfigured?.(scope.account) ??
        this.credentials.isConfigured(scope.provider, scope.capability, scope.account)
      )
    )
      return outcome('incomplete', 'Add the required credential fields and check again.');
    if (adapter.inventorySource === 'configuration')
      return outcome(
        'unsupported',
        'Credential fields are set. No read-only access check is available.',
      );

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        adapter.verifyAccess
          ? adapter
              .verifyAccess(scope.account)
              .then(() => readOutcome({ resources: [], headroom: 'unknown' }))
          : adapter.inventory(scope.account).then(readOutcome),
        new Promise<CredentialVerification>((resolve) => {
          timer = setTimeout(
            () =>
              resolve(
                outcome('unavailable', 'The provider did not answer the access check in time.'),
              ),
            CHECK_TIMEOUT_MS,
          );
        }),
      ]);
    } catch (error) {
      const code = accessRejection(error);
      return code
        ? rejected(code, 'this service read', error)
        : outcome(
            'unavailable',
            'The provider check could not complete. Try again or review its status.',
          );
    } finally {
      clearTimeout(timer);
    }
  }

  private async check(scope: Scope) {
    const snapshot = this.capture(scope);
    return this.record(snapshot, await this.verify(scope));
  }

  async manual(scope: Scope, preview = false) {
    await this.manualCooldown(scope.provider);
    return preview ? this.verify(scope) : this.check(scope);
  }

  async verifyProvider(provider: ProviderName, account?: string) {
    const scopes = this.scopes(provider).filter(
      (scope) => account === undefined || scope.account === account,
    );
    await this.manualCooldown(provider);
    return this.checkScopes(scopes);
  }

  private scopes(provider: ProviderName): Scope[] {
    return this.capabilities
      .list()
      .filter(
        (adapter) => adapter.provider === provider && adapter.inventorySource !== 'configuration',
      )
      .flatMap((adapter) =>
        this.credentials
          .accounts(provider)
          .filter(
            (account) =>
              adapter.isConfigured?.(account) ??
              this.credentials.isConfigured(provider, adapter.capability, account),
          )
          .map((account) => ({ provider, account, capability: adapter.capability })),
      );
  }

  private async checkScopes(scopes: Scope[]) {
    const results: (Scope & CredentialVerification)[] = [];
    for (let start = 0; start < scopes.length; start += CHECK_CONCURRENCY) {
      // oxlint-disable-next-line eslint/no-await-in-loop
      const batch = await Promise.all(
        scopes.slice(start, start + CHECK_CONCURRENCY).map(async (scope) => {
          try {
            return { ...scope, ...(await this.check(scope)) };
          } catch {
            return {
              ...scope,
              ...outcome('unavailable', 'The access check could not be recorded.'),
            };
          }
        }),
      );
      results.push(...batch);
    }
    return results;
  }

  async daily(now = Date.now()) {
    // 03:00 in Vietnam is 20:00 UTC. Offset the date before selecting its daily run.
    const dayMs = 24 * 60 * 60_000;
    const offset = 4 * 60 * 60_000;
    const boundary = Math.floor((now + offset) / dayMs) * dayMs - offset;
    const due: Scope[] = [];
    for (const provider of PROVIDER_NAMES) {
      const scopes = this.scopes(provider);
      if (!scopes.length) continue;
      // oxlint-disable-next-line eslint/no-await-in-loop
      if ((await this.claim(`daily:${provider}`, boundary, dayMs)) === 0) {
        due.push(...scopes);
      }
    }
    return (await this.checkScopes(due)).length;
  }

  private async manualCooldown(provider: ProviderName) {
    const remaining = await this.claim(`manual:${provider}`, Date.now(), MANUAL_COOLDOWN_MS);
    if (remaining !== 0)
      throw new HttpException(
        {
          message: `Try again in ${remaining} seconds. Each provider can be checked once per minute.`,
          retryAfter: remaining,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
  }

  /** Zero means the caller acquired the window. The version check holds across replicas. */
  private async claim(key: string, now: number, window: number): Promise<number> {
    for (let attempt = 0; attempt < 8; attempt++) {
      const row = await this.records.read<{ startedAt: number }>('credential-check-runs', key);
      const remaining = (row?.value.startedAt ?? 0) + window - now;
      if (remaining > 0) return Math.ceil(remaining / 1000);
      if (
        await this.records.write('credential-check-runs', key, row?.version ?? 0, {
          startedAt: now,
        })
      )
        return 0;
    }
    throw new ServiceUnavailableException('The access check could not start.');
  }

  async observeRead(snapshot: Snapshot, report: InventoryReport) {
    if (snapshot.fingerprint) await this.record(snapshot, readOutcome(report), true);
  }

  async observeRejection(snapshot: Snapshot, error: unknown, operation: string) {
    // Cloudflare tokens can cover independent read and write permissions.
    // A denied mutation is recorded by routing and does not replace a read check.
    if (snapshot.scope.provider === 'cloudflare' && operation !== 'this service read') return;
    const code = accessRejection(error);
    if (snapshot.fingerprint && code)
      await this.record(snapshot, rejected(code, operation, error), true);
  }

  async list(): Promise<CredentialVerificationHistory[]> {
    const accounts = new Map(
      PROVIDER_NAMES.flatMap((provider) =>
        this.credentials
          .accounts(provider)
          .map(
            (account) =>
              [
                JSON.stringify([provider, this.credentials.accountIdentity(provider, account)]),
                account,
              ] as const,
          ),
      ),
    );
    const results = new Map<string, CredentialVerificationHistory>();
    let after = '';
    for (;;) {
      const records = await this.records.list<History>('credential-checks', '', after);
      for (const { value } of records) {
        const { provider, capability, history } = value;
        const account = value.identity
          ? accounts.get(JSON.stringify([provider, value.identity]))
          : this.credentials.accounts(provider).find((label) => label === value.account);
        if (!account) continue;
        const scope = { provider, capability, account };
        const current = this.fingerprint(scope);
        const key = JSON.stringify([provider, account, capability]);
        const previous = results.get(key)?.history ?? [];
        const checks = history.map(({ fingerprint, ...check }) => ({
          ...check,
          current: value.identity !== undefined && current !== null && fingerprint === current,
        }));
        results.set(key, {
          ...scope,
          history: [...previous, ...checks].toSorted((a, b) =>
            b.checkedAt.localeCompare(a.checkedAt),
          ),
        });
      }
      const last = records.at(-1);
      if (!last) return [...results.values()];
      after = last.key;
    }
  }
}
