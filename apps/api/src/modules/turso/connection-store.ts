import { BadRequestException, Injectable } from '@nestjs/common';
import {
  CredentialStore,
  type CredentialAddress,
} from '../../platform/credentials/credential-store';
import type { AuditActor } from '../../platform/identity/principal';
import {
  TURSO_CONNECTION_FIELD,
  parseTursoAccountDocument,
  serializeTursoAccountDocument,
  type TursoAccountDocument,
} from './account';

const PROVIDER = 'turso';

/** The Capability slot the shared connection document lives under. */
const CONNECTION_CAPABILITY = 'database';

/** The Hub per-field Credential name the legacy layout used. */
const LEGACY_FIELDS = ['tursoApiToken'] as const;

/**
 * Reads and writes the Turso connection documents.
 *
 * Each Account's document lives in the encrypted Credential store. An
 * installation that still has Hub's `tursoApiToken` field is read through the
 * legacy path.
 */
@Injectable()
export class TursoConnectionStore {
  constructor(private readonly credentials: CredentialStore) {}

  address(workspaceId: string, account: string): CredentialAddress {
    return {
      workspaceId,
      provider: PROVIDER,
      account,
      capability: CONNECTION_CAPABILITY,
      field: TURSO_CONNECTION_FIELD,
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
              (field === TURSO_CONNECTION_FIELD ||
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
  ): Promise<TursoAccountDocument | undefined> {
    try {
      const value = await this.credentials.read(this.address(workspaceId, account), actor);
      if (value !== undefined && value !== '')
        return parseTursoAccountDocument({ ...JSON.parse(value), account });
    } catch (error) {
      if (
        error instanceof SyntaxError ||
        (error instanceof Error && /Invalid shared Turso/u.test(error.message))
      )
        throw new BadRequestException('Invalid shared Turso connection');
      throw error;
    }
    return await this.readLegacy(workspaceId, account, actor);
  }

  async write(
    workspaceId: string,
    document: TursoAccountDocument,
    actor: AuditActor,
  ): Promise<void> {
    await this.credentials.put(
      this.address(workspaceId, document.account),
      serializeTursoAccountDocument(document),
      actor,
    );
  }

  private async readLegacy(
    workspaceId: string,
    account: string,
    actor: AuditActor,
  ): Promise<TursoAccountDocument | undefined> {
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
    if (!values.tursoApiToken) return undefined;
    try {
      return parseTursoAccountDocument({
        account,
        apiToken: values.tursoApiToken,
        scope: {},
      });
    } catch {
      return undefined;
    }
  }
}
