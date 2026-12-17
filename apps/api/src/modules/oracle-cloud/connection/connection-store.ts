import { BadRequestException, Injectable } from '@nestjs/common';
import type { Capability } from '@ostia/contracts';
import {
  CredentialStore,
  type CredentialAddress,
} from '../../../platform/credentials/credential-store';
import type { AuditActor } from '../../../platform/identity/principal';
import {
  ORACLE_CLOUD_CONNECTION_FIELD,
  parseOracleAccountDocument,
  serializeOracleAccountDocument,
  type OracleAccountDocument,
} from './account';

const PROVIDER = 'oracle-cloud';

/** The Capability slot the shared connection document lives under. */
const CONNECTION_CAPABILITY = 'network';

/** The Hub per-field Credential names the legacy layout used. */
const LEGACY_FIELDS = {
  oracleOcid: 'oracleOcid',
  oracleUserOcid: 'oracleUserOcid',
  oracleFingerprint: 'oracleFingerprint',
  oraclePrivateKey: 'oraclePrivateKey',
  oracleRegion: 'oracleRegion',
  oracleCompartmentId: 'oracleCompartmentId',
} as const;

/**
 * Reads and writes the Oracle Cloud connection documents.
 *
 * Each Account's document lives in the encrypted Credential store, so every
 * caller reads the same signing principal, resource tenancy and Service
 * overrides. An installation that still has Hub's per-field OCI Credentials
 * is read through the legacy path: the fields are assembled into the same
 * document shape instead of being silently invisible.
 */
@Injectable()
export class OracleCloudConnectionStore {
  constructor(private readonly credentials: CredentialStore) {}

  address(workspaceId: string, account: string): CredentialAddress {
    return {
      workspaceId,
      provider: PROVIDER,
      account,
      capability: CONNECTION_CAPABILITY,
      field: ORACLE_CLOUD_CONNECTION_FIELD,
    };
  }

  /** Every Account label with a stored Oracle Cloud connection or legacy fields. */
  async accounts(workspaceId: string): Promise<string[]> {
    const rows = await this.credentials.list(workspaceId);
    return [
      ...new Set(
        rows
          .filter(
            ({ provider, field }) =>
              provider === PROVIDER &&
              (field === ORACLE_CLOUD_CONNECTION_FIELD ||
                Object.values(LEGACY_FIELDS).includes(field as never)),
          )
          .map(({ account }) => account),
      ),
    ].sort();
  }

  async read(
    workspaceId: string,
    account: string,
    actor: AuditActor,
  ): Promise<OracleAccountDocument | undefined> {
    try {
      const value = await this.credentials.read(this.address(workspaceId, account), actor);
      if (value !== undefined && value !== '') {
        return parseOracleAccountDocument({ ...JSON.parse(value), account });
      }
    } catch (error) {
      if (
        error instanceof SyntaxError ||
        (error instanceof Error && /Invalid shared Oracle Cloud/u.test(error.message))
      )
        throw new BadRequestException('Invalid shared Oracle Cloud connection');
      throw error;
    }
    return await this.readLegacy(workspaceId, account, actor);
  }

  async write(
    workspaceId: string,
    document: OracleAccountDocument,
    actor: AuditActor,
  ): Promise<void> {
    await this.credentials.put(
      this.address(workspaceId, document.account),
      serializeOracleAccountDocument(document),
      actor,
    );
  }

  /**
   * Assemble a document from Hub's per-field credentials.
   *
   * Only a complete signing set (tenancy, user, fingerprint, key, region)
   * becomes an Account; anything less is no connection rather than a broken
   * one. The compartment is the account default and the root is explicit.
   */
  private async readLegacy(
    workspaceId: string,
    account: string,
    actor: AuditActor,
  ): Promise<OracleAccountDocument | undefined> {
    const rows = (await this.credentials.list(workspaceId)).filter(
      (row) => row.provider === PROVIDER && row.account === account,
    );
    const values: Record<string, string> = {};
    for (const row of rows) {
      if (!Object.values(LEGACY_FIELDS).includes(row.field as never)) continue;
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
    const tenancy = values.oracleOcid;
    const user = values.oracleUserOcid;
    const fingerprint = values.oracleFingerprint;
    const privateKey = values.oraclePrivateKey;
    const region = values.oracleRegion;
    if (!tenancy || !user || !fingerprint || !privateKey || !region) return undefined;
    try {
      return parseOracleAccountDocument({
        account,
        resourceTenancy: tenancy,
        signing: { tenancy, user, fingerprint, privateKey, region },
        compartment: values.oracleCompartmentId ?? tenancy,
        overrides: {},
      });
    } catch {
      return undefined;
    }
  }

  /** Saved credential fields for one Capability, used by the ported OCI form. */
  async capabilityFields(
    workspaceId: string,
    account: string,
    capability: Capability,
    actor: AuditActor,
  ): Promise<Record<string, string>> {
    const rows = (await this.credentials.list(workspaceId)).filter(
      (row) =>
        row.provider === PROVIDER && row.account === account && row.capability === capability,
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
      if (value !== undefined) values[row.field] = value;
    }
    return values;
  }
}
