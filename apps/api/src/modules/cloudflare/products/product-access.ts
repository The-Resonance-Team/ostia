import { BadRequestException, Injectable } from '@nestjs/common';
import type { AccountName } from '@ostia/contracts';
import type { AuditActor } from '../../../platform/identity/principal';
import { CloudflareConnectionStore } from '../connection/connection-store';
import { cloudflareCandidates, type CloudflareTokenCandidate } from '../connection/selection';
import type { CloudflareStoredConnection } from '../connection/token';

/** One Cloudflare Account resolved from the stored connection, with its tokens. */
export type CloudflareAccountAccess = {
  readonly connection: CloudflareStoredConnection;
  readonly account: AccountName;
  readonly accountId: string;
  readonly tokens: readonly CloudflareTokenCandidate[];
};

/**
 * Resolves which Cloudflare Account a product request reads and which tokens
 * may serve it.
 *
 * Account IDs are the stable identity (ADR 0017): the Control Account label is
 * only a lookup into the stored connection's links. The primary token for the
 * account ranks first through the connection layer's candidate ordering.
 */
@Injectable()
export class CloudflareProductAccess {
  constructor(private readonly connection: CloudflareConnectionStore) {}

  async resolve(
    workspaceId: string,
    actor: AuditActor,
    account?: AccountName,
  ): Promise<CloudflareAccountAccess> {
    const connection = await this.connection.read(workspaceId, actor);
    const link = account
      ? connection.accounts.find((entry) => entry.account === account || entry.id === account)
      : connection.accounts[0];
    if (!link)
      throw new BadRequestException(
        account
          ? `Cloudflare account ${account} is not connected`
          : 'Connect a Cloudflare account first',
      );
    const tokens = cloudflareCandidates(connection.tokens, link.id);
    if (tokens.length === 0)
      throw new BadRequestException(`No Cloudflare token covers ${link.account}`);
    return { connection, account: link.account, accountId: link.id, tokens };
  }
}
