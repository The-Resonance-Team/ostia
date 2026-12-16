import { BadRequestException, Injectable } from '@nestjs/common';
import { DEFAULT_ACCOUNT } from '../../../credentials/credentials';
import {
  CredentialStore,
  type CredentialAddress,
} from '../../../platform/credentials/credential-store';
import type { AuditActor } from '../../../platform/identity/principal';
import {
  EMPTY_CLOUDFLARE_CONNECTION,
  cloudflareConnectionField,
  parseCloudflareConnection,
  serializeCloudflareConnection,
  type CloudflareStoredConnection,
} from './token';

const PROVIDER = 'cloudflare';
const CAPABILITY = 'storage';
const ACCOUNT = DEFAULT_ACCOUNT;
const TOKEN_FIELD = 'cloudflareApiToken';

/**
 * Reads and writes the shared Cloudflare connection document.
 *
 * The document lives in the encrypted Credential store under one Workspace,
 * so every caller (the connection surface and the product surfaces) reads
 * the same tokens and account links without duplicating the address or the
 * parse rules. Callers pass the Workspace and audit actor they already
 * established from the request.
 */
@Injectable()
export class CloudflareConnectionStore {
  constructor(private readonly credentials: CredentialStore) {}

  address(workspaceId: string): CredentialAddress {
    return {
      workspaceId,
      provider: PROVIDER,
      account: ACCOUNT,
      capability: CAPABILITY,
      field: cloudflareConnectionField,
    };
  }

  async read(workspaceId: string, actor: AuditActor): Promise<CloudflareStoredConnection> {
    try {
      const value = await this.credentials.read(this.address(workspaceId), actor);
      return value === undefined ? EMPTY_CLOUDFLARE_CONNECTION : parseCloudflareConnection(value);
    } catch (error) {
      if (error instanceof Error && /Invalid shared Cloudflare connection/u.test(error.message))
        throw new BadRequestException(error.message);
      throw error;
    }
  }

  async write(
    workspaceId: string,
    connection: CloudflareStoredConnection,
    actor: AuditActor,
  ): Promise<void> {
    await this.credentials.put(
      this.address(workspaceId),
      serializeCloudflareConnection(connection),
      actor,
    );
  }

  /** Stored token fields that are not part of the shared connection yet. */
  async savedTokens(
    workspaceId: string,
    actor: AuditActor,
    connection: CloudflareStoredConnection,
  ): Promise<string[]> {
    const known = new Set(connection.tokens.map(({ token }) => token));
    const rows = await this.credentials.list(workspaceId);
    const values: string[] = [];
    for (const row of rows) {
      if (row.provider !== PROVIDER || row.field !== TOKEN_FIELD) continue;
      const value = await this.credentials.read(
        {
          workspaceId,
          provider: row.provider,
          account: row.account,
          capability: row.capability,
          field: row.field,
        },
        actor,
      );
      if (value !== undefined && value !== '' && !known.has(value)) values.push(value);
    }
    return [...new Set(values)];
  }
}
