import type {
  CloudflareAccessCheck,
  CloudflareConnectionReport,
  CloudflareServiceReadCheck,
} from '@ostia/contracts';
import {
  cloudflareAccountOverlap,
  matchCloudflareAccounts,
  type CloudflareAccount,
} from './account';
import {
  inspectCloudflareToken,
  syncCloudflareToken,
  type CloudflareClientOptions,
} from './discovery';
import { CloudflareConnectionError } from './errors';
import { CloudflareApiError, isCloudflarePermissionRejection } from './http';
import { cloudflareCandidates, setCloudflarePrimary } from './selection';
import { checkCloudflareServiceReads } from './service-reads';
import {
  cloudflareAccountIds,
  cloudflareAccountNames,
  type CloudflareAccountLink,
  type CloudflareStoredConnection,
} from './token';

export type CloudflareConnectionOptions = CloudflareClientOptions & {
  readonly now?: () => Date;
};

/** What one connect or refresh did: the new connection plus its status. */
export type CloudflareConnectionResult = {
  readonly connection: CloudflareStoredConnection;
  readonly status: CloudflareConnectionReport;
};

/** The fields a status call may add on top of the stored connection. */
type StatusExtra = {
  readonly syncedAccounts?: readonly string[];
  readonly importFailures?: number;
  readonly canImportSavedToken?: boolean;
  readonly refreshError?: string;
  readonly access?: readonly CloudflareAccessCheck[];
  readonly services?: readonly CloudflareServiceReadCheck[];
};

/**
 * The Cloudflare connection layer: token discovery, account overlap by
 * Cloudflare Account ID, primary per token (ADR 0017), refresh that keeps the
 * last good result on error, and service read checks.
 *
 * It owns no storage. A caller reads the stored document, calls this service,
 * and writes the returned connection back - so a failed refresh can return the
 * previous connection unchanged instead of erasing access.
 */
export class CloudflareConnectionService {
  private readonly now: () => Date;

  constructor(private readonly options: CloudflareConnectionOptions = {}) {
    this.now = options.now ?? (() => new Date());
  }

  /** The public status of one stored connection; never a token value. */
  status(
    connection: CloudflareStoredConnection,
    extra: StatusExtra = {},
  ): CloudflareConnectionReport {
    const { tokens, accounts } = connection;
    const ids = new Set(cloudflareAccountIds(tokens));
    const names = cloudflareAccountNames(tokens);
    const bound = accounts
      .filter(({ id }) => ids.has(id))
      .map(({ id, account, name }) => {
        const displayName = names.get(id) ?? name;
        return { id, account, ...(displayName !== undefined && { name: displayName }) };
      });
    const { refreshError, ...rest } = extra;
    return {
      configured: tokens.length > 0,
      accountCount: ids.size,
      tokens: tokens.map(({ id, accounts: tokenAccounts, primaryAccountId, discoveryFailed }) => ({
        id,
        accountCount: tokenAccounts.length,
        accountIds: tokenAccounts,
        ...(primaryAccountId !== undefined && { primaryAccountId }),
        discoveryFailed: discoveryFailed === true,
      })),
      accounts: bound,
      ...rest,
      ...(refreshError !== undefined && { refreshError }),
      checkedAt: this.now().toISOString(),
    };
  }

  /** The token ids that can see each Cloudflare Account ID (overlap by ID). */
  overlap(connection: CloudflareStoredConnection): Map<string, string[]> {
    return cloudflareAccountOverlap(connection.tokens);
  }

  /**
   * Connect one token, or import saved tokens, into the stored connection.
   *
   * A token that is already saved is refreshed in place: its id and primary
   * account survive.
   */
  async connect(
    connection: CloudflareStoredConnection,
    input: { token?: string; importSavedToken?: boolean },
    savedTokens: readonly string[] = [],
  ): Promise<CloudflareConnectionResult> {
    if (input.importSavedToken) return await this.importSaved(connection, savedTokens);
    // Hub's PUT with no token refreshed every saved token; the UI's Refresh
    // button still sends that empty body, so it must re-discover, not fail.
    if (input.token === undefined) {
      if (connection.tokens.length === 0)
        throw new CloudflareConnectionError('Enter a Cloudflare User API token.');
      return await this.refresh(connection);
    }
    if (typeof input.token !== 'string' || input.token === '')
      throw new CloudflareConnectionError('Enter a Cloudflare User API token.');
    const entries = new Map(connection.tokens.map((token) => [token.token, token]));
    const sync = await syncCloudflareToken(input.token, entries.get(input.token), this.options);
    entries.set(input.token, sync.credential);
    const tokens = [...entries.values()];
    const { accounts, syncedAccounts } = this.bindAccounts(connection.accounts, sync.discovered);
    return this.result({ tokens, accounts }, { syncedAccounts });
  }

  /**
   * Refresh every stored token.
   *
   * A token that cannot be refreshed keeps its previous accounts, names and
   * permissions and is marked `discoveryFailed`; the status keeps showing the
   * last good result and names the refresh error. Nothing is erased by a
   * failed refresh.
   */
  async refresh(connection: CloudflareStoredConnection): Promise<CloudflareConnectionResult> {
    if (connection.tokens.length === 0) return this.result(connection);
    const entries = new Map(connection.tokens.map((token) => [token.token, token]));
    const discovered: CloudflareAccount[] = [];
    const failures: string[] = [];
    await Promise.all(
      connection.tokens.map(async (previous) => {
        try {
          const sync = await syncCloudflareToken(previous.token, previous, this.options);
          entries.set(previous.token, sync.credential);
          discovered.push(...sync.discovered);
        } catch (error) {
          entries.set(previous.token, { ...previous, discoveryFailed: true });
          failures.push(error instanceof Error ? error.message : String(error));
        }
      }),
    );
    const { accounts, syncedAccounts } = this.bindAccounts(connection.accounts, discovered);
    const refreshError =
      failures.length === 0
        ? undefined
        : failures.length === connection.tokens.length
          ? `No Cloudflare token could be refreshed. The previous result is kept. ${failures[0]}`
          : `${failures.length} of ${connection.tokens.length} Cloudflare tokens could not be refreshed; their previous result is kept. ${failures[0]}`;
    return this.result(
      { tokens: [...entries.values()], accounts },
      { ...(syncedAccounts.length > 0 && { syncedAccounts }), refreshError },
    );
  }

  /** Change one token's primary account (ADR 0017). */
  setPrimary(
    connection: CloudflareStoredConnection,
    tokenId: string,
    accountId: string,
  ): CloudflareConnectionResult {
    const tokens = setCloudflarePrimary(connection.tokens, tokenId, accountId);
    return this.result({ ...connection, tokens });
  }

  /**
   * Inspect each bound account's token permissions.
   *
   * An explicit 401/403 from every covering token is `unauthorized`; an
   * unclear answer from any of them is `ambiguous` and is never reported as a
   * rejection.
   */
  async inspectAccess(connection: CloudflareStoredConnection): Promise<CloudflareAccessCheck[]> {
    const inspections = new Map<string, Awaited<ReturnType<typeof inspectCloudflareToken>>>();
    const checks: CloudflareAccessCheck[] = [];
    for (const { id, account } of connection.accounts) {
      const checkedAt = this.now().toISOString();
      const candidates = cloudflareCandidates(connection.tokens, id);
      if (candidates.length === 0) {
        checks.push({
          accountId: id,
          state: 'unreachable',
          message: `No Cloudflare token covers ${account}.`,
          checkedAt,
        });
        continue;
      }
      let ambiguous: string | undefined;
      let rejected: string | undefined;
      let verified: CloudflareAccessCheck | undefined;
      for (const candidate of candidates) {
        let inspection = inspections.get(candidate.value);
        if (inspection === undefined) {
          inspection = await inspectCloudflareToken(
            candidate.value,
            connection.accounts.map((entry) => entry.id),
            this.options,
          );
          inspections.set(candidate.value, inspection);
        }
        if (inspection.state === 'inspected') {
          const groups = inspection.permissions[id] ?? 0;
          verified = {
            accountId: id,
            state: groups > 0 ? 'verified' : 'partial',
            message:
              groups > 0
                ? `The token grants ${groups} permission ${groups === 1 ? 'group' : 'groups'} on this account.`
                : 'The token sees this account but grants no account-scoped permission group.',
            checkedAt,
            permissionGroups: groups,
          };
          break;
        }
        if (inspection.state === 'rejected') rejected = inspection.message;
        else ambiguous = inspection.message;
      }
      checks.push(
        verified ??
          (ambiguous !== undefined
            ? { accountId: id, state: 'ambiguous', message: ambiguous, checkedAt }
            : {
                accountId: id,
                state: 'unauthorized',
                message: rejected ?? 'Cloudflare did not accept any token for this account.',
                checkedAt,
              }),
      );
    }
    return checks;
  }

  /** Prove Cloudflare service reads for every bound account. */
  async checkServices(
    connection: CloudflareStoredConnection,
  ): Promise<CloudflareServiceReadCheck[]> {
    return await checkCloudflareServiceReads({
      accounts: connection.accounts.map(({ id, account }) => ({ id, account })),
      tokens: connection.tokens,
      options: this.options,
      now: this.now,
    });
  }

  /** The status plus the latest access and service evidence. */
  async report(connection: CloudflareStoredConnection): Promise<CloudflareConnectionReport> {
    const [access, services] = await Promise.all([
      this.inspectAccess(connection),
      this.checkServices(connection),
    ]);
    return this.status(connection, { access, services });
  }

  private async importSaved(
    connection: CloudflareStoredConnection,
    savedTokens: readonly string[],
  ): Promise<CloudflareConnectionResult> {
    const known = new Set(connection.tokens.map(({ token }) => token));
    const pending = [...new Set(savedTokens)].filter((token) => !known.has(token));
    if (pending.length === 0)
      throw new CloudflareConnectionError('There are no saved Cloudflare API tokens to import.');
    const entries = new Map(connection.tokens.map((token) => [token.token, token]));
    const discovered: CloudflareAccount[] = [];
    const failures: unknown[] = [];
    let importFailures = 0;
    const settled = await Promise.allSettled(
      pending.map((token) => syncCloudflareToken(token, entries.get(token), this.options)),
    );
    for (const [index, outcome] of settled.entries()) {
      if (outcome.status === 'fulfilled') {
        entries.set(outcome.value.credential.token, outcome.value.credential);
        discovered.push(...outcome.value.discovered);
      } else {
        failures.push(outcome.reason);
        const previous = entries.get(pending[index]!);
        if (previous) entries.set(previous.token, { ...previous, discoveryFailed: true });
        else importFailures += 1;
      }
    }
    if (importFailures === pending.length) {
      const rejected = failures.find(isCloudflarePermissionRejection);
      if (rejected) throw rejected;
      const first = failures[0];
      throw new CloudflareApiError(
        'upstream',
        `Cloudflare could not discover accounts for the saved tokens. ${first instanceof Error ? first.message : String(first)}`,
      );
    }
    const { accounts, syncedAccounts } = this.bindAccounts(connection.accounts, discovered);
    return this.result(
      { tokens: [...entries.values()], accounts },
      { syncedAccounts, ...(importFailures > 0 && { importFailures }) },
    );
  }

  private bindAccounts(
    existing: readonly CloudflareAccountLink[],
    discovered: readonly CloudflareAccount[],
  ): { accounts: CloudflareAccountLink[]; syncedAccounts: string[] } {
    const matches = matchCloudflareAccounts(discovered, existing);
    const merged = new Map<string, CloudflareAccountLink>(
      existing.map(({ id, account, name }) => [
        id,
        { id, account, ...(name !== undefined && { name }) },
      ]),
    );
    for (const { cloudflareId, account } of matches) {
      const name = discovered.find(({ id }) => id === cloudflareId)?.name;
      merged.set(cloudflareId, {
        id: cloudflareId,
        account,
        ...(name !== undefined && { name }),
      });
    }
    return {
      accounts: [...merged.values()],
      syncedAccounts: matches.map(({ account }) => account),
    };
  }

  private result(
    connection: CloudflareStoredConnection,
    extra: StatusExtra = {},
  ): CloudflareConnectionResult {
    return { connection, status: this.status(connection, extra) };
  }
}
