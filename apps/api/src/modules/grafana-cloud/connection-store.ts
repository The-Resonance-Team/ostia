import { BadRequestException, Injectable } from '@nestjs/common';
import {
  CredentialStore,
  type CredentialAddress,
} from '../../platform/credentials/credential-store';
import type { AuditActor } from '../../platform/identity/principal';
import {
  GRAFANA_CLOUD_CONNECTION_FIELD,
  parseGrafanaCloudAccountDocument,
  serializeGrafanaCloudAccountDocument,
  type GrafanaCloudAccountDocument,
} from './account';

const PROVIDER = 'grafana-cloud';

/** The Capability slot the shared connection document lives under. */
const CONNECTION_CAPABILITY = 'monitoring';

/** The Hub per-field Credential names the legacy layout used. */
const LEGACY_FIELDS = ['grafanaCloudApiToken', 'grafanaCloudStackId'] as const;

/**
 * Reads and writes the Grafana Cloud connection documents.
 *
 * Each Account's document lives in the encrypted Credential store. An
 * installation that still has Hub's per-field Grafana Cloud credentials is
 * read through the legacy path, with the stack ID becoming the organization.
 */
@Injectable()
export class GrafanaCloudConnectionStore {
  constructor(private readonly credentials: CredentialStore) {}

  address(workspaceId: string, account: string): CredentialAddress {
    return {
      workspaceId,
      provider: PROVIDER,
      account,
      capability: CONNECTION_CAPABILITY,
      field: GRAFANA_CLOUD_CONNECTION_FIELD,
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
              (field === GRAFANA_CLOUD_CONNECTION_FIELD ||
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
  ): Promise<GrafanaCloudAccountDocument | undefined> {
    try {
      const value = await this.credentials.read(this.address(workspaceId, account), actor);
      if (value !== undefined && value !== '')
        return parseGrafanaCloudAccountDocument({ ...JSON.parse(value), account });
    } catch (error) {
      if (
        error instanceof SyntaxError ||
        (error instanceof Error && /Invalid shared Grafana Cloud/u.test(error.message))
      )
        throw new BadRequestException('Invalid shared Grafana Cloud connection');
      throw error;
    }
    return await this.readLegacy(workspaceId, account, actor);
  }

  async write(
    workspaceId: string,
    document: GrafanaCloudAccountDocument,
    actor: AuditActor,
  ): Promise<void> {
    await this.credentials.put(
      this.address(workspaceId, document.account),
      serializeGrafanaCloudAccountDocument(document),
      actor,
    );
  }

  private async readLegacy(
    workspaceId: string,
    account: string,
    actor: AuditActor,
  ): Promise<GrafanaCloudAccountDocument | undefined> {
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
    if (!values.grafanaCloudApiToken || !values.grafanaCloudStackId) return undefined;
    try {
      return parseGrafanaCloudAccountDocument({
        account,
        token: values.grafanaCloudApiToken,
        scope: { organization: values.grafanaCloudStackId },
      });
    } catch {
      return undefined;
    }
  }
}
