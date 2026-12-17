import { BadRequestException, Injectable } from '@nestjs/common';
import {
  CredentialStore,
  type CredentialAddress,
} from '../../platform/credentials/credential-store';
import type { AuditActor } from '../../platform/identity/principal';
import {
  ATLAS_CONNECTION_FIELD,
  parseAtlasAccountDocument,
  serializeAtlasAccountDocument,
  type AtlasAccountDocument,
} from './account';

const PROVIDER = 'mongodb-atlas';

/** The Capability slot the shared connection document lives under. */
const CONNECTION_CAPABILITY = 'database';

/** The Hub per-field Credential names the legacy layout used. */
const LEGACY_FIELDS = ['mongodbAtlasPublicKey', 'mongodbAtlasPrivateKey'] as const;

/**
 * Reads and writes the Atlas connection documents.
 *
 * Each Account's document lives in the encrypted Credential store. An
 * installation that still has Hub's public/private key fields is read
 * through the legacy path: both must be present before they become an
 * Account, so half a key pair never looks like a working connection.
 */
@Injectable()
export class AtlasConnectionStore {
  constructor(private readonly credentials: CredentialStore) {}

  address(workspaceId: string, account: string): CredentialAddress {
    return {
      workspaceId,
      provider: PROVIDER,
      account,
      capability: CONNECTION_CAPABILITY,
      field: ATLAS_CONNECTION_FIELD,
    };
  }

  async accounts(workspaceId: string): Promise<string[]> {
    const rows = await this.credentials.list(workspaceId);
    return [
      ...new Set(
        rows
          .filter(
            ({ provider, field }) =>
              provider === PROVIDER &&
              (field === ATLAS_CONNECTION_FIELD ||
                LEGACY_FIELDS.includes(field as (typeof LEGACY_FIELDS)[number])),
          )
          .map(({ account }) => account),
      ),
    ].sort();
  }

  async read(
    workspaceId: string,
    account: string,
    actor: AuditActor,
  ): Promise<AtlasAccountDocument | undefined> {
    try {
      const value = await this.credentials.read(this.address(workspaceId, account), actor);
      if (value !== undefined && value !== '')
        return parseAtlasAccountDocument({ ...JSON.parse(value), account });
    } catch (error) {
      if (
        error instanceof SyntaxError ||
        (error instanceof Error && /Invalid shared MongoDB Atlas/u.test(error.message))
      )
        throw new BadRequestException('Invalid shared MongoDB Atlas connection');
      throw error;
    }
    return await this.readLegacy(workspaceId, account, actor);
  }

  async write(
    workspaceId: string,
    document: AtlasAccountDocument,
    actor: AuditActor,
  ): Promise<void> {
    await this.credentials.put(
      this.address(workspaceId, document.account),
      serializeAtlasAccountDocument(document),
      actor,
    );
  }

  private async readLegacy(
    workspaceId: string,
    account: string,
    actor: AuditActor,
  ): Promise<AtlasAccountDocument | undefined> {
    const rows = (await this.credentials.list(workspaceId)).filter(
      (row) =>
        row.provider === PROVIDER &&
        row.account === account &&
        LEGACY_FIELDS.includes(row.field as (typeof LEGACY_FIELDS)[number]),
    );
    const values: Record<string, string> = {};
    for (const row of rows) {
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
      if (value !== undefined && value !== '') values[row.field] = value;
    }
    if (!values.mongodbAtlasPublicKey || !values.mongodbAtlasPrivateKey) return undefined;
    try {
      return parseAtlasAccountDocument({
        account,
        publicKey: values.mongodbAtlasPublicKey,
        privateKey: values.mongodbAtlasPrivateKey,
        scope: {},
      });
    } catch {
      return undefined;
    }
  }
}
