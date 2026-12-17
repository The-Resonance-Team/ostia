import { BadRequestException, Injectable } from '@nestjs/common';
import {
  CredentialStore,
  type CredentialAddress,
} from '../../platform/credentials/credential-store';
import type { AuditActor } from '../../platform/identity/principal';
import {
  SUPABASE_CONNECTION_FIELD,
  parseSupabaseAccountDocument,
  serializeSupabaseAccountDocument,
  type SupabaseAccountDocument,
} from './account';

const PROVIDER = 'supabase';

/** The Capability slot the shared connection document lives under. */
const CONNECTION_CAPABILITY = 'database';

/** The Hub per-field Credential names the legacy layout used. */
const LEGACY_FIELDS = [
  'supabaseAccessToken',
  'supabaseProjectRef',
  'supabaseStorageServiceKey',
] as const;

/**
 * Reads and writes the Supabase connection documents.
 *
 * Each Account's document lives in the encrypted Credential store. An
 * installation that still has Hub's per-field Credentials is read through
 * the legacy path: the token and project reference must both be present, and
 * the storage key stays optional.
 */
@Injectable()
export class SupabaseConnectionStore {
  constructor(private readonly credentials: CredentialStore) {}

  address(workspaceId: string, account: string): CredentialAddress {
    return {
      workspaceId,
      provider: PROVIDER,
      account,
      capability: CONNECTION_CAPABILITY,
      field: SUPABASE_CONNECTION_FIELD,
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
              (field === SUPABASE_CONNECTION_FIELD ||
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
  ): Promise<SupabaseAccountDocument | undefined> {
    try {
      const value = await this.credentials.read(this.address(workspaceId, account), actor);
      if (value !== undefined && value !== '')
        return parseSupabaseAccountDocument({ ...JSON.parse(value), account });
    } catch (error) {
      if (
        error instanceof SyntaxError ||
        (error instanceof Error && /Invalid shared Supabase/u.test(error.message))
      )
        throw new BadRequestException('Invalid shared Supabase connection');
      throw error;
    }
    return await this.readLegacy(workspaceId, account, actor);
  }

  async write(
    workspaceId: string,
    document: SupabaseAccountDocument,
    actor: AuditActor,
  ): Promise<void> {
    await this.credentials.put(
      this.address(workspaceId, document.account),
      serializeSupabaseAccountDocument(document),
      actor,
    );
  }

  private async readLegacy(
    workspaceId: string,
    account: string,
    actor: AuditActor,
  ): Promise<SupabaseAccountDocument | undefined> {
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
    if (!values.supabaseAccessToken || !values.supabaseProjectRef) return undefined;
    try {
      return parseSupabaseAccountDocument({
        account,
        accessToken: values.supabaseAccessToken,
        ...(values.supabaseStorageServiceKey === undefined
          ? {}
          : { storageServiceKey: values.supabaseStorageServiceKey }),
        scope: { projectRef: values.supabaseProjectRef },
      });
    } catch {
      return undefined;
    }
  }
}
