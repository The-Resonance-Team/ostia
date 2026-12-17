import { BadRequestException, Injectable } from '@nestjs/common';
import {
  CredentialStore,
  type CredentialAddress,
} from '../../../platform/credentials/credential-store';
import type { AuditActor } from '../../../platform/identity/principal';
import {
  UPSTASH_CONNECTION_FIELD,
  parseUpstashAccountDocument,
  serializeUpstashAccountDocument,
  type UpstashAccountDocument,
} from './account';

const PROVIDER = 'upstash';

/** The Capability slot the shared connection document lives under. */
const CONNECTION_CAPABILITY = 'cache';

/** The Hub per-field Credential names the legacy layout used. */
const LEGACY_FIELDS = ['upstashEmail', 'upstashApiKey'] as const;

/**
 * Reads and writes the Upstash connection documents.
 *
 * Each Account's document lives in the encrypted Credential store. An
 * installation that still has Hub's `upstashEmail`/`upstashApiKey` fields
 * is read through the legacy path: both must be present before they become an
 * Account, so half a credential never looks like a working connection.
 */
@Injectable()
export class UpstashConnectionStore {
  constructor(private readonly credentials: CredentialStore) {}

  address(workspaceId: string, account: string): CredentialAddress {
    return {
      workspaceId,
      provider: PROVIDER,
      account,
      capability: CONNECTION_CAPABILITY,
      field: UPSTASH_CONNECTION_FIELD,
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
              (field === UPSTASH_CONNECTION_FIELD ||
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
  ): Promise<UpstashAccountDocument | undefined> {
    try {
      const value = await this.credentials.read(this.address(workspaceId, account), actor);
      if (value !== undefined && value !== '')
        return parseUpstashAccountDocument({ ...JSON.parse(value), account });
    } catch (error) {
      if (
        error instanceof SyntaxError ||
        (error instanceof Error && /Invalid shared Upstash/u.test(error.message))
      )
        throw new BadRequestException('Invalid shared Upstash connection');
      throw error;
    }
    return await this.readLegacy(workspaceId, account, actor);
  }

  async write(
    workspaceId: string,
    document: UpstashAccountDocument,
    actor: AuditActor,
  ): Promise<void> {
    await this.credentials.put(
      this.address(workspaceId, document.account),
      serializeUpstashAccountDocument(document),
      actor,
    );
  }

  private async readLegacy(
    workspaceId: string,
    account: string,
    actor: AuditActor,
  ): Promise<UpstashAccountDocument | undefined> {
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
    if (!values.upstashEmail || !values.upstashApiKey) return undefined;
    try {
      return parseUpstashAccountDocument({
        account,
        management: { email: values.upstashEmail, apiKey: values.upstashApiKey },
        scope: {},
      });
    } catch {
      return undefined;
    }
  }
}
