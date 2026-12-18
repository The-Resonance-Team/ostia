/**
 * The legacy hosted-Control state seam.
 *
 * Hub ran the Control API against a private remote state service. Ostia owns
 * its state in PostgreSQL through the platform stores (CredentialStore,
 * FlowCatalog, FlowKeys, QuotaAdmission, JobQueue, AuditLog), so this adapter
 * exists only for the ported controllers that have not moved yet: without
 * CONTROL_STATE_URL they use the local data directory, exactly like a dev run,
 * and with it they speak the old RPC. New code must use the platform stores,
 * never this module.
 */
import type {
  AccountCreate,
  AccountSummary,
  AccountUpdate,
  DecisionPage,
  DecisionQuery,
  OracleAccountDefaults,
} from '@ostia/contracts';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { RedactionService } from './credentials/redaction.service';
import type { CredentialsFile } from './credentials/credential-store';
import type { Capability } from './providers/capability';
import type { QuotaKey } from './quotas/quota-counter';
import type { ProviderName } from './providers/provider';
import type { NewRoutingDecision, RoutingDecision } from './routing/routing-decision';

import {
  cloudflareAccountField,
  cloudflareConnectionField,
} from './credentials/cloudflare-connection';
import { ACCOUNT_CREDENTIAL_SCOPE, DEFAULT_ACCOUNT } from './credentials/credentials';

type StoredAccount = AccountSummary & { id: string };
const credentialSnapshot = new AsyncLocalStorage<{
  file: CredentialsFile;
  accounts: StoredAccount[];
  cloudflareCiphertext?: string;
}>();
type CredentialAddress = {
  provider: ProviderName;
  capability: Capability | typeof ACCOUNT_CREDENTIAL_SCOPE;
  field: string;
  accountId?: string;
};
type EncryptedField = CredentialAddress & { ciphertext: string };
export type QuotaState = { used: number; exhausted: number };

export function hostedCredentials(): CredentialsFile | undefined {
  return credentialSnapshot.getStore()?.file;
}

export function hostedAccounts(provider: ProviderName): AccountSummary[] {
  const rows =
    credentialSnapshot.getStore()?.accounts.filter((item) => item.provider === provider) ?? [];
  const defaultAccount = rows.find(({ account }) => account === DEFAULT_ACCOUNT) ?? {
    provider,
    account: DEFAULT_ACCOUNT,
    email: null,
    note: null,
  };
  return [defaultAccount, ...rows.filter(({ account }) => account !== DEFAULT_ACCOUNT)].map(
    ({ account, email, note }) => ({ provider, account, email, note }),
  );
}

export function hostedIdentity(provider: ProviderName, account: string): string | undefined {
  if (!credentialSnapshot.getStore()) return undefined;
  return hostedAccountId(provider, account);
}

function hostedAccountId(provider: ProviderName, account: string): string {
  if (account === DEFAULT_ACCOUNT) return DEFAULT_ACCOUNT;
  const id = credentialSnapshot
    .getStore()
    ?.accounts.find((item) => item.provider === provider && item.account === account)?.id;
  if (!id) throw new BadRequestException('Unknown account for this provider');
  return id;
}

function credentialContext({ provider, capability, field, accountId }: CredentialAddress): Buffer {
  // The default keeps the original AAD so rows encrypted before account support still decrypt.
  const address = [provider, capability, field];
  if (accountId && accountId !== DEFAULT_ACCOUNT) address.push(accountId);
  return Buffer.from(JSON.stringify(address), 'utf8');
}

export class HostedState {
  private readonly key: Buffer;

  constructor(
    private readonly url: URL,
    private readonly secret: string,
    encryptionKey: string,
  ) {
    this.key = Buffer.from(encryptionKey, 'base64url');
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      secret.length < 32 ||
      this.key.length !== 32
    ) {
      throw new Error('Invalid hosted Control state configuration');
    }
  }

  async call<T>(operation: string, values?: unknown): Promise<T> {
    try {
      const response = await fetch(this.url, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.secret}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ operation, values }),
        redirect: 'error',
        signal: AbortSignal.timeout(9000),
      });
      if (!response.ok) throw new Error('State request rejected');
      return ((await response.json()) as { result: T }).result;
    } catch {
      throw new ServiceUnavailableException('Control state is temporarily unavailable');
    }
  }

  async withCredentials<T>(callback: () => T): Promise<T> {
    const { accounts, fields } = await this.call<{
      accounts: StoredAccount[];
      fields: EncryptedField[];
    }>('credentialsSnapshot');
    const file: Record<
      string,
      Record<string, Record<string, Record<string, string>>>
    > = Object.create(null);
    for (const row of fields) {
      const label =
        row.accountId === DEFAULT_ACCOUNT
          ? DEFAULT_ACCOUNT
          : accounts.find(({ provider, id }) => provider === row.provider && id === row.accountId)
              ?.account;
      if (!label) continue;
      const provider = (file[row.provider] ??= Object.create(null));
      const account = (provider[label] ??= Object.create(null));
      const capability = (account[row.capability] ??= Object.create(null));
      capability[row.field] = this.decrypt(row);
    }
    const cloudflareCiphertext = fields.find(
      ({ provider, accountId, capability, field }) =>
        provider === 'cloudflare' &&
        accountId === DEFAULT_ACCOUNT &&
        capability === 'storage' &&
        field === cloudflareConnectionField,
    )?.ciphertext;
    return credentialSnapshot.run(
      { file: file as unknown as CredentialsFile, accounts, cloudflareCiphertext },
      callback,
    );
  }

  async setCredential(
    address: CredentialAddress,
    value: string,
    account = DEFAULT_ACCOUNT,
    actor?: string,
  ): Promise<void> {
    const scoped = { ...address, accountId: hostedAccountId(address.provider, account) };
    const saved = await this.call<boolean>('credentialSet', {
      ...scoped,
      actor,
      ciphertext: value === '' ? null : this.encrypt(scoped, value),
    });
    if (!saved) throw new BadRequestException('Unknown account for this provider');
  }

  async setServiceCredentials(
    provider: ProviderName,
    capability: CredentialAddress['capability'],
    account: string,
    fields: readonly { field: string; value: string }[],
    actor?: string,
  ): Promise<void> {
    const accountId = hostedAccountId(provider, account);
    const saved = await this.call<boolean>('serviceCredentialsSet', {
      provider,
      accountId,
      capability,
      actor,
      fields: fields.map(({ field, value }) => ({
        field,
        ciphertext:
          value === '' ? null : this.encrypt({ provider, accountId, capability, field }, value),
      })),
    });
    if (!saved) throw new BadRequestException('Unknown account for this provider');
  }

  async saveCloudflareConnection(
    value: string,
    accounts: readonly { account: string; id: string; cloudflareId: string; created: boolean }[],
    actor: string,
  ): Promise<void> {
    const scope = { provider: 'cloudflare', capability: 'storage' } as const;
    const expected = credentialSnapshot.getStore()?.cloudflareCiphertext ?? null;
    const saved = await this.call<boolean>('cloudflareConnectionSet', {
      actor,
      expected,
      ciphertext: this.encrypt(
        { ...scope, accountId: DEFAULT_ACCOUNT, field: cloudflareConnectionField },
        value,
      ),
      accounts: accounts.map(({ account, id, cloudflareId, created }) => ({
        account,
        id,
        created,
        ciphertext: this.encrypt(
          { ...scope, accountId: id, field: cloudflareAccountField },
          cloudflareId,
        ),
      })),
    });
    if (!saved) throw new ConflictException('The Cloudflare connection changed. Try again.');
  }

  async createAccount(
    input: AccountCreate,
    actor: string,
    oracle?: OracleAccountDefaults,
  ): Promise<AccountSummary> {
    const id = randomUUID();
    const created = await this.call<AccountSummary | null>('accountCreate', {
      ...input,
      id,
      note: input.note ?? null,
      email: input.email ?? null,
      actor,
      ...(oracle && {
        fields: Object.entries(oracle).map(([field, value]) => ({
          capability: ACCOUNT_CREDENTIAL_SCOPE,
          field,
          ciphertext: this.encrypt(
            {
              provider: input.provider,
              accountId: id,
              capability: ACCOUNT_CREDENTIAL_SCOPE,
              field,
            },
            value,
          ),
        })),
      }),
    });
    if (!created) throw new BadRequestException('An account with this label already exists');
    return created;
  }

  async updateAccount(input: AccountUpdate, actor: string): Promise<AccountSummary> {
    const updated = await this.call<AccountSummary | null>('accountUpdate', { ...input, actor });
    if (!updated)
      throw new BadRequestException(
        'This account label is unavailable or the account no longer exists',
      );
    return updated;
  }

  async deleteAccount(provider: ProviderName, account: string, actor: string): Promise<void> {
    if (account === DEFAULT_ACCOUNT)
      throw new BadRequestException('The default account cannot be deleted');
    const deleted = await this.call<boolean>('accountDelete', { provider, account, actor });
    if (!deleted) throw new BadRequestException('Unknown account for this provider');
  }

  quota(
    provider: ProviderName,
    capability: Capability,
    account = DEFAULT_ACCOUNT,
  ): Promise<QuotaState> {
    return this.call('quota', {
      provider,
      capability,
      accountId: hostedAccountId(provider, account),
    });
  }

  async quotas(scopes: readonly QuotaKey[]): Promise<QuotaState[]> {
    // Keep each worker request within the private RPC's request size limit.
    const batchSize = 200;
    const batches = Array.from({ length: Math.ceil(scopes.length / batchSize) }, (_, index) =>
      scopes
        .slice(index * batchSize, (index + 1) * batchSize)
        .map(({ provider, capability, account }) => ({
          provider,
          capability,
          accountId: hostedAccountId(provider, account),
        })),
    );
    return (
      await Promise.all(
        batches.map((batch) => this.call<QuotaState[]>('quotaBatch', { scopes: batch })),
      )
    ).flat();
  }

  reserve(
    provider: ProviderName,
    capability: Capability,
    limit: number,
    account = DEFAULT_ACCOUNT,
  ): Promise<boolean> {
    return this.call('reserve', {
      provider,
      capability,
      limit,
      accountId: hostedAccountId(provider, account),
    });
  }

  exhaust(
    provider: ProviderName,
    capability: Capability,
    account = DEFAULT_ACCOUNT,
  ): Promise<void> {
    return this.call('exhaust', {
      provider,
      capability,
      accountId: hostedAccountId(provider, account),
    });
  }

  window(): Promise<number> {
    return this.call('window');
  }

  rotation(): Promise<number> {
    return this.call('rotationNext');
  }

  peekRotation(): Promise<number> {
    return this.call('rotationPeek');
  }

  private encrypt(address: CredentialAddress, value: string): string {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce);
    cipher.setAAD(credentialContext(address));
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64url');
  }

  private decrypt(row: EncryptedField): string {
    try {
      const data = Buffer.from(row.ciphertext, 'base64url');
      const cipher = createDecipheriv('aes-256-gcm', this.key, data.subarray(0, 12));
      cipher.setAuthTag(data.subarray(12, 28));
      cipher.setAAD(credentialContext(row));
      return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8');
    } catch {
      throw new ServiceUnavailableException('Control credentials could not be read');
    }
  }
}

let hostedState: HostedState | undefined;

export function getHostedState(): HostedState | undefined {
  if (hostedState) return hostedState;
  const { CONTROL_STATE_URL, CONTROL_STATE_SECRET, CONTROL_STATE_ENCRYPTION_KEY, VERCEL } =
    process.env;
  if (VERCEL !== '1' && !CONTROL_STATE_URL) return undefined;
  if (!CONTROL_STATE_URL || !CONTROL_STATE_SECRET || !CONTROL_STATE_ENCRYPTION_KEY) {
    throw new Error('Hosted Control state has not been configured');
  }
  hostedState = new HostedState(
    new URL(CONTROL_STATE_URL),
    CONTROL_STATE_SECRET,
    CONTROL_STATE_ENCRYPTION_KEY,
  );
  return hostedState;
}

export class HostedDecisions {
  constructor(
    private readonly state: HostedState,
    private readonly redaction?: RedactionService,
  ) {}

  append(decision: NewRoutingDecision): Promise<RoutingDecision> {
    return this.state.call('decision', {
      ...decision,
      detail:
        decision.detail === null
          ? null
          : (this.redaction?.redact(decision.detail) ?? decision.detail),
    });
  }

  list(limit = 50): Promise<RoutingDecision[]> {
    return this.state.call('decisions', { limit });
  }

  page(query: DecisionQuery): Promise<DecisionPage> {
    return this.state.call('decisionPage', query);
  }

  trace(requestId: string | number): Promise<RoutingDecision[]> {
    return this.state.call('decisionTrace', { requestId });
  }
}

export class HostedRoutingPin {
  constructor(private readonly state: HostedState) {}

  get(): Promise<ProviderName | null> {
    return this.state.call('pinGet');
  }

  set(provider: ProviderName, actor?: string): Promise<ProviderName> {
    return this.state.call('pinSet', { provider, actor });
  }

  async clear(actor?: string): Promise<void> {
    await this.state.call('pinSet', { provider: null, actor });
  }
}
