import { BadRequestException, Injectable } from '@nestjs/common';
import {
  CredentialStore,
  type CredentialAddress,
} from '../../platform/credentials/credential-store';
import type { AuditActor } from '../../platform/identity/principal';
import {
  AZURE_CONNECTION_FIELD,
  parseAzureAccountDocument,
  serializeAzureAccountDocument,
  type AzureAccountDocument,
} from './account';

const PROVIDER = 'azure';

/** The Capability slot the shared connection document lives under. */
const CONNECTION_CAPABILITY = 'compute';

/** The Hub per-field Credential names the legacy layout used. */
const LEGACY_FIELDS = [
  'azureTenantId',
  'azureClientId',
  'azureClientSecret',
  'azureSubscriptionId',
] as const;

/**
 * Reads and writes the Azure connection documents.
 *
 * Each Account's document lives in the encrypted Credential store. An
 * installation that still has Hub's per-field Azure credentials is read
 * through the legacy path, with the tenant and subscription becoming the
 * scope.
 */
@Injectable()
export class AzureConnectionStore {
  constructor(private readonly credentials: CredentialStore) {}

  address(workspaceId: string, account: string): CredentialAddress {
    return {
      workspaceId,
      provider: PROVIDER,
      account,
      capability: CONNECTION_CAPABILITY,
      field: AZURE_CONNECTION_FIELD,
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
              (field === AZURE_CONNECTION_FIELD ||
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
  ): Promise<AzureAccountDocument | undefined> {
    try {
      const value = await this.credentials.read(this.address(workspaceId, account), actor);
      if (value !== undefined && value !== '')
        return parseAzureAccountDocument({ ...JSON.parse(value), account });
    } catch (error) {
      if (
        error instanceof SyntaxError ||
        (error instanceof Error && /Invalid shared Azure/u.test(error.message))
      )
        throw new BadRequestException('Invalid shared Azure connection');
      throw error;
    }
    return await this.readLegacy(workspaceId, account, actor);
  }

  async write(
    workspaceId: string,
    document: AzureAccountDocument,
    actor: AuditActor,
  ): Promise<void> {
    await this.credentials.put(
      this.address(workspaceId, document.account),
      serializeAzureAccountDocument(document),
      actor,
    );
  }

  private async readLegacy(
    workspaceId: string,
    account: string,
    actor: AuditActor,
  ): Promise<AzureAccountDocument | undefined> {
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
    if (
      !values.azureTenantId ||
      !values.azureClientId ||
      !values.azureClientSecret ||
      !values.azureSubscriptionId
    )
      return undefined;
    try {
      return parseAzureAccountDocument({
        account,
        clientId: values.azureClientId,
        clientSecret: values.azureClientSecret,
        scope: {
          tenantId: values.azureTenantId,
          subscriptionId: values.azureSubscriptionId,
        },
      });
    } catch {
      return undefined;
    }
  }
}
