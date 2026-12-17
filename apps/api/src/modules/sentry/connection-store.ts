import { BadRequestException, Injectable } from '@nestjs/common';
import {
  CredentialStore,
  type CredentialAddress,
} from '../../platform/credentials/credential-store';
import type { AuditActor } from '../../platform/identity/principal';
import {
  SENTRY_CONNECTION_FIELD,
  parseSentryAccountDocument,
  serializeSentryAccountDocument,
  type SentryAccountDocument,
} from './account';

const PROVIDER = 'sentry';

/** The Capability slot the shared connection document lives under. */
const CONNECTION_CAPABILITY = 'monitoring';

/** The Hub per-field Credential names the legacy layout used. */
const LEGACY_FIELDS = ['sentryAuthToken'] as const;

/**
 * Reads and writes the Sentry connection documents.
 *
 * Each Account's document lives in the encrypted Credential store. An
 * installation that still has Hub's per-field Sentry credentials is read
 * through the legacy path.
 */
@Injectable()
export class SentryConnectionStore {
  constructor(private readonly credentials: CredentialStore) {}

  address(workspaceId: string, account: string): CredentialAddress {
    return {
      workspaceId,
      provider: PROVIDER,
      account,
      capability: CONNECTION_CAPABILITY,
      field: SENTRY_CONNECTION_FIELD,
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
              (field === SENTRY_CONNECTION_FIELD ||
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
  ): Promise<SentryAccountDocument | undefined> {
    try {
      const value = await this.credentials.read(this.address(workspaceId, account), actor);
      if (value !== undefined && value !== '')
        return parseSentryAccountDocument({ ...JSON.parse(value), account });
    } catch (error) {
      if (
        error instanceof SyntaxError ||
        (error instanceof Error && /Invalid shared Sentry/u.test(error.message))
      )
        throw new BadRequestException('Invalid shared Sentry connection');
      throw error;
    }
    return await this.readLegacy(workspaceId, account, actor);
  }

  async write(
    workspaceId: string,
    document: SentryAccountDocument,
    actor: AuditActor,
  ): Promise<void> {
    await this.credentials.put(
      this.address(workspaceId, document.account),
      serializeSentryAccountDocument(document),
      actor,
    );
  }

  private async readLegacy(
    workspaceId: string,
    account: string,
    actor: AuditActor,
  ): Promise<SentryAccountDocument | undefined> {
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
    if (!values.sentryAuthToken) return undefined;
    try {
      return parseSentryAccountDocument({
        account,
        token: values.sentryAuthToken,
        scope: {},
      });
    } catch {
      return undefined;
    }
  }
}
