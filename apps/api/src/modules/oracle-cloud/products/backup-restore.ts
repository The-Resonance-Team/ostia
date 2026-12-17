import { Injectable } from '@nestjs/common';
import type {
  OracleCloudBackup,
  OracleCloudBackupReport,
  OracleCloudRestoreRequest,
  OracleCloudRestoreResult,
} from '@ostia/contracts';
import { resolveOracleServiceScope, type OracleAccountDocument } from '../connection/account';
import { OracleCloudConnectionError } from '../connection/errors';
import {
  listOraclePages,
  oracleCloudJson,
  settleOracleReads,
  type OracleCloudFetch,
  type OracleCloudRequestInput,
} from '../connection/http';
import { OCI_CORE_API_VERSION, OCI_CORE_HOST } from './inventory';

type BackupRow = {
  readonly id?: string;
  readonly displayName?: string;
  readonly lifecycleState?: string;
  readonly sizeInGBs?: number;
  readonly timeCreated?: string;
};

export type OracleCloudBackupOptions = {
  readonly fetch?: OracleCloudFetch;
  readonly date?: Date;
  readonly timeoutMs?: number;
};

/**
 * Block and boot volume backups, and restoring one into a new volume.
 *
 * The two backup lists are independent: a denied boot-volume backup list keeps
 * the block volume backups and is reported as a warning. A restore creates a
 * volume from the backup's source details - it never mutates or deletes the
 * backup - and only a returned volume id proves it.
 */
@Injectable()
export class OracleCloudBackupService {
  private readonly fetchImpl: OracleCloudFetch;
  private readonly date?: Date;
  private readonly timeoutMs: number;

  constructor(options: OracleCloudBackupOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.date = options.date;
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  async backups(document: OracleAccountDocument): Promise<OracleCloudBackupReport> {
    const scope = resolveOracleServiceScope(document, 'storage');
    const credentials = this.credentialsOf(document, 'storage');
    const common = {
      fetchImpl: this.fetchImpl,
      credentials,
      service: 'storage',
      ...(this.date === undefined ? {} : { date: this.date }),
      timeoutMs: this.timeoutMs,
    };
    const core = `${OCI_CORE_HOST(scope.region)}/${OCI_CORE_API_VERSION}`;
    const partial = await settleOracleReads<OracleCloudBackup>([
      {
        service: 'storage',
        label: 'block volume backups',
        read: () => this.list(common, `${core}/volumeBackups`, scope.compartment, 'volume-backup'),
      },
      {
        service: 'storage',
        label: 'boot volume backups',
        read: () =>
          this.list(common, `${core}/bootVolumeBackups`, scope.compartment, 'boot-volume-backup'),
      },
    ]);
    return {
      account: document.account,
      partial: partial.failures.length > 0,
      backups: partial.items,
      warnings: partial.warnings,
      failures: partial.failures,
    };
  }

  async restore(
    document: OracleAccountDocument,
    request: OracleCloudRestoreRequest,
  ): Promise<OracleCloudRestoreResult> {
    if (request.backupKind !== 'volume-backup' && request.backupKind !== 'boot-volume-backup')
      throw new OracleCloudConnectionError('Choose a block or boot volume backup.');
    if (typeof request.backupId !== 'string' || request.backupId === '')
      throw new OracleCloudConnectionError('Choose a backup to restore.');
    if (typeof request.availabilityDomain !== 'string' || request.availabilityDomain === '')
      throw new OracleCloudConnectionError('Enter an availability domain.');
    const scope = resolveOracleServiceScope(document, 'storage');
    const compartment =
      request.compartment === undefined || request.compartment === ''
        ? scope.compartment
        : request.compartment;
    const boot = request.backupKind === 'boot-volume-backup';
    const url = new URL(
      `${OCI_CORE_HOST(scope.region)}/${OCI_CORE_API_VERSION}/${boot ? 'bootVolumes' : 'volumes'}`,
    );
    const body = JSON.stringify({
      availabilityDomain: request.availabilityDomain,
      compartmentId: compartment,
      ...(request.displayName === undefined ? {} : { displayName: request.displayName }),
      sourceDetails: { type: boot ? 'bootVolumeBackup' : 'volumeBackup', id: request.backupId },
    });
    const { value } = await oracleCloudJson<Record<string, unknown>>({
      fetchImpl: this.fetchImpl,
      credentials: this.credentialsOf(document, 'storage'),
      operation: boot ? 'OCI boot volume restore' : 'OCI volume restore',
      service: 'storage',
      url,
      method: 'POST',
      body,
      ...(this.date === undefined ? {} : { date: this.date }),
      timeoutMs: this.timeoutMs,
    });
    const volumeId = typeof value.id === 'string' ? value.id : undefined;
    if (volumeId === undefined)
      throw new OracleCloudConnectionError('OCI did not return the restored volume.');
    return {
      kind: boot ? 'boot-volume' : 'volume',
      name: typeof value.displayName === 'string' ? value.displayName : volumeId,
      volumeId,
      sourceBackupId: request.backupId,
    };
  }

  private credentialsOf(document: OracleAccountDocument, capability: 'storage') {
    const scope = resolveOracleServiceScope(document, capability);
    return {
      oracleOcid: scope.signing.tenancy,
      oracleUserOcid: scope.signing.user,
      oracleFingerprint: scope.signing.fingerprint,
      oraclePrivateKey: scope.signing.privateKey,
      oracleRegion: scope.region,
    };
  }

  private async list(
    common: Omit<OracleCloudRequestInput, 'url' | 'method' | 'body' | 'operation'>,
    endpoint: string,
    compartment: string,
    kind: 'volume-backup' | 'boot-volume-backup',
  ): Promise<readonly OracleCloudBackup[]> {
    const { items } = await listOraclePages<BackupRow>({
      ...common,
      operation: `Oracle Cloud ${kind} list`,
      url: endpoint,
      query: { compartmentId: compartment },
      limit: { param: 'limit', value: 100 },
    });
    return items.flatMap((row) => {
      if (typeof row.id !== 'string' || row.id === '') return [];
      return [
        {
          id: row.id,
          kind,
          name: row.displayName ?? row.id,
          ...(row.lifecycleState === undefined ? {} : { lifecycleState: row.lifecycleState }),
          ...(row.sizeInGBs === undefined ? {} : { sizeInGBs: row.sizeInGBs }),
          ...(row.timeCreated === undefined ? {} : { timeCreated: row.timeCreated }),
        },
      ];
    });
  }
}
