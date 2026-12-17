import { describe, expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import type { OracleAccountDocument } from '../connection/account';
import type { OracleCloudFetch } from '../connection/http';
import { OracleCloudBackupService } from './backup-restore';

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const TENANCY = 'ocid1.tenancy.oc1..fixture';

const document: OracleAccountDocument = {
  account: 'apps',
  resourceTenancy: TENANCY,
  signing: {
    tenancy: TENANCY,
    user: 'ocid1.user.oc1..fixture',
    fingerprint: `${'aa:'.repeat(15)}aa`,
    privateKey,
    region: 'ap-singapore-1',
  },
  compartment: TENANCY,
  overrides: {},
};

const service = (fetch: OracleCloudFetch) => new OracleCloudBackupService({ fetch });

describe('OCI backup and restore', () => {
  test('a denied boot volume backup list keeps the block volume backups', async () => {
    const fetch: OracleCloudFetch = async (input) => {
      const path = new URL(input).pathname;
      if (path === '/20160918/volumeBackups')
        return new Response(
          JSON.stringify([{ id: 'backup-1', displayName: 'data', sizeInGBs: 50 }]),
        );
      if (path === '/20160918/bootVolumeBackups')
        return new Response(JSON.stringify({ message: 'denied' }), { status: 403 });
      return new Response('[]');
    };
    const report = await service(fetch).backups(document);
    expect(report.partial).toBe(true);
    expect(report.backups.map(({ id, kind }) => ({ id, kind }))).toEqual([
      { id: 'backup-1', kind: 'volume-backup' },
    ]);
    expect(report.failures[0]).toMatchObject({ kind: 'forbidden' });
    expect(report.warnings[0]).toMatch(/boot volume backups/u);
  });

  test('restores a block volume backup with its source details', async () => {
    let body: unknown;
    const fetch: OracleCloudFetch = async (input, init) => {
      expect(new URL(input).pathname).toBe('/20160918/volumes');
      body = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ id: 'volume-new', displayName: 'restored' }));
    };
    const result = await service(fetch).restore(document, {
      backupId: 'backup-1',
      backupKind: 'volume-backup',
      availabilityDomain: 'AD-1',
      displayName: 'restored',
    });
    expect(result).toEqual({
      kind: 'volume',
      name: 'restored',
      volumeId: 'volume-new',
      sourceBackupId: 'backup-1',
    });
    expect(body).toMatchObject({
      availabilityDomain: 'AD-1',
      compartmentId: TENANCY,
      sourceDetails: { type: 'volumeBackup', id: 'backup-1' },
    });
  });

  test('restores a boot volume backup to the boot volume endpoint', async () => {
    const fetch: OracleCloudFetch = async (input) => {
      expect(new URL(input).pathname).toBe('/20160918/bootVolumes');
      return new Response(JSON.stringify({ id: 'boot-new' }));
    };
    const result = await service(fetch).restore(document, {
      backupId: 'boot-backup',
      backupKind: 'boot-volume-backup',
      availabilityDomain: 'AD-1',
    });
    expect(result.kind).toBe('boot-volume');
    expect(result.name).toBe('boot-new');
  });

  test('an answer without a volume id is a failure', async () => {
    const fetch: OracleCloudFetch = async () => new Response(JSON.stringify({}));
    await expect(
      service(fetch).restore(document, {
        backupId: 'backup-1',
        backupKind: 'volume-backup',
        availabilityDomain: 'AD-1',
      }),
    ).rejects.toThrow('OCI did not return the restored volume.');
  });

  test('a missing availability domain is refused before the request', async () => {
    let called = false;
    const fetch: OracleCloudFetch = async () => {
      called = true;
      return new Response('{}');
    };
    await expect(
      service(fetch).restore(document, {
        backupId: 'backup-1',
        backupKind: 'volume-backup',
        availabilityDomain: '',
      }),
    ).rejects.toThrow('Enter an availability domain.');
    expect(called).toBe(false);
  });
});
