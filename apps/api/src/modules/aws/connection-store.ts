import { BadRequestException, Injectable } from '@nestjs/common';
import {
  CredentialStore,
  type CredentialAddress,
} from '../../platform/credentials/credential-store';
import type { AuditActor } from '../../platform/identity/principal';
import {
  AWS_CONNECTION_FIELD,
  parseAwsAccountDocument,
  serializeAwsAccountDocument,
  type AwsAccountDocument,
} from './account';

const PROVIDER = 'aws';

/** The Capability slot the shared connection document lives under. */
const CONNECTION_CAPABILITY = 'compute';

/** The Hub per-field Credential names the legacy layout used. */
const LEGACY_FIELDS = [
  'awsAccessKeyId',
  'awsSecretAccessKey',
  'awsSessionToken',
  'awsRegion',
] as const;

/**
 * Reads and writes the AWS connection documents.
 *
 * Each Account's document lives in the encrypted Credential store. An
 * installation that still has Hub's per-field AWS credentials is read through
 * the legacy path, with the region becoming the scope.
 */
@Injectable()
export class AwsConnectionStore {
  constructor(private readonly credentials: CredentialStore) {}

  address(workspaceId: string, account: string): CredentialAddress {
    return {
      workspaceId,
      provider: PROVIDER,
      account,
      capability: CONNECTION_CAPABILITY,
      field: AWS_CONNECTION_FIELD,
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
              (field === AWS_CONNECTION_FIELD ||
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
  ): Promise<AwsAccountDocument | undefined> {
    try {
      const value = await this.credentials.read(this.address(workspaceId, account), actor);
      if (value !== undefined && value !== '')
        return parseAwsAccountDocument({ ...JSON.parse(value), account });
    } catch (error) {
      if (
        error instanceof SyntaxError ||
        (error instanceof Error && /Invalid shared AWS/u.test(error.message))
      )
        throw new BadRequestException('Invalid shared AWS connection');
      throw error;
    }
    return await this.readLegacy(workspaceId, account, actor);
  }

  async write(workspaceId: string, document: AwsAccountDocument, actor: AuditActor): Promise<void> {
    await this.credentials.put(
      this.address(workspaceId, document.account),
      serializeAwsAccountDocument(document),
      actor,
    );
  }

  private async readLegacy(
    workspaceId: string,
    account: string,
    actor: AuditActor,
  ): Promise<AwsAccountDocument | undefined> {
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
    if (!values.awsAccessKeyId || !values.awsSecretAccessKey || !values.awsRegion) return undefined;
    try {
      return parseAwsAccountDocument({
        account,
        accessKeyId: values.awsAccessKeyId,
        secretAccessKey: values.awsSecretAccessKey,
        ...(values.awsSessionToken === undefined ? {} : { sessionToken: values.awsSessionToken }),
        scope: { region: values.awsRegion },
      });
    } catch {
      return undefined;
    }
  }
}
