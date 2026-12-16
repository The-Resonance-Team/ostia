import { describe, expect, test } from 'bun:test';
import { generateKeyPairSync, verify } from 'node:crypto';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { OracleCloudStorageAdapter } from './oracle-cloud-buckets.adapter';

function credentials(values: Credentials): Pick<CredentialAdapter, 'get'> {
  return { get: () => values };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

/** A throwaway RSA key pair: the private key signs, the public key verifies. */
const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const OCI_OK = {
  oracleOcid: 'ocid1.tenancy.oc1..example',
  oracleUserOcid: 'ocid1.user.oc1..example',
  oracleFingerprint: 'aa:bb:cc:dd:ee:ff:00:11:22:33:44:55:66:77:88:99',
  oraclePrivateKey: privateKey,
  oracleRegion: 'us-ashburn-1',
};

/** The namespace `GET /n` returns as a JSON string. */
const NAMESPACE = 'control-namespace';

/** Buckets as `GET /n/{namespace}/b` returns them, trimmed to what the adapter reads. */
const BUCKETS = [
  { name: 'control-assets', namespace: NAMESPACE, compartmentId: 'ocid1.tenancy.oc1..example' },
  { name: 'control-backups', namespace: NAMESPACE, compartmentId: 'ocid1.tenancy.oc1..example' },
];

/** Volume backups as the list endpoint returns them, trimmed. */
const VOLUME_BACKUPS = [
  {
    id: 'ocid1.volumebackup.oc1.iad.aaaaaaa',
    displayName: 'control-data',
    lifecycleState: 'AVAILABLE',
    compartmentId: 'ocid1.tenancy.oc1..example',
  },
];

/** Boot volume backups as the list endpoint returns them, trimmed. */
const BOOT_VOLUME_BACKUPS = [
  {
    id: 'ocid1.bootvolumebackup.oc1.iad.aaaaaaa',
    displayName: 'control-boot',
    lifecycleState: 'AVAILABLE',
    compartmentId: 'ocid1.tenancy.oc1..example',
  },
];

/** The date the signature is computed with, so the test can verify it. */
const DATE = new Date('2026-01-02T03:04:05Z');

describe('OracleCloudStorageAdapter', () => {
  test('reads the namespace, then lists buckets, signed, following opc-next-page', async () => {
    const requests: { url: string; host: string | null; date: string | null }[] = [];
    const adapter = new OracleCloudStorageAdapter({
      credentials: credentials(OCI_OK),
      date: DATE,
      fetch: async (input, init) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        requests.push({ url, host: headers.get('host'), date: headers.get('date') });
        if (new URL(url).pathname === '/n') return json(NAMESPACE);
        const parsed = new URL(url);
        const page = parsed.searchParams.get('page');
        if (parsed.pathname.endsWith('/b')) {
          return page === null
            ? json(BUCKETS.slice(0, 1), 200, { 'opc-next-page': 'page-2' })
            : json(BUCKETS.slice(1));
        }
        if (parsed.pathname === '/20160918/volumeBackups') return json(VOLUME_BACKUPS);
        if (parsed.pathname === '/20160918/bootVolumeBackups') return json(BOOT_VOLUME_BACKUPS);
        return json([]);
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        { id: 'control-assets', kind: 'object-storage-bucket', name: 'control-assets' },
        { id: 'control-backups', kind: 'object-storage-bucket', name: 'control-backups' },
        { id: 'ocid1.volumebackup.oc1.iad.aaaaaaa', kind: 'volume-backup', name: 'control-data' },
        {
          id: 'ocid1.bootvolumebackup.oc1.iad.aaaaaaa',
          kind: 'boot-volume-backup',
          name: 'control-boot',
        },
      ],
      headroom: 'unknown',
    });
    expect(requests.map(({ url }) => url)).toEqual([
      'https://objectstorage.us-ashburn-1.oraclecloud.com/n',
      'https://objectstorage.us-ashburn-1.oraclecloud.com/n/control-namespace/b?compartmentId=ocid1.tenancy.oc1..example&limit=1000',
      'https://objectstorage.us-ashburn-1.oraclecloud.com/n/control-namespace/b?compartmentId=ocid1.tenancy.oc1..example&limit=1000&page=page-2',
      'https://iaas.us-ashburn-1.oraclecloud.com/20160918/volumes?compartmentId=ocid1.tenancy.oc1..example&limit=100',
      'https://iaas.us-ashburn-1.oraclecloud.com/20160918/bootVolumes?compartmentId=ocid1.tenancy.oc1..example&limit=100',
      'https://iaas.us-ashburn-1.oraclecloud.com/20160918/volumeBackups?compartmentId=ocid1.tenancy.oc1..example&limit=100',
      'https://iaas.us-ashburn-1.oraclecloud.com/20160918/bootVolumeBackups?compartmentId=ocid1.tenancy.oc1..example&limit=100',
    ]);
    expect(requests.every(({ date }) => date === DATE.toUTCString())).toBe(true);
    expect(adapter.provider).toBe('oracle-cloud');
    expect(adapter.capability).toBe('storage');
  });

  test('the bucket request signature verifies with the public key', async () => {
    let signingUrl = '';
    let authorization = '';
    const adapter = new OracleCloudStorageAdapter({
      credentials: credentials(OCI_OK),
      date: DATE,
      fetch: async (input, init) => {
        const url = String(input);
        if (new URL(url).pathname === '/n') return json(NAMESPACE);
        signingUrl = url;
        authorization = new Headers(init?.headers).get('authorization') ?? '';
        return json([]);
      },
    });

    await adapter.inventory();

    const target = new URL(signingUrl);
    const signingString = [
      `(request-target): get ${target.pathname}${target.search}`,
      `host: ${target.host}`,
      `date: ${DATE.toUTCString()}`,
    ].join('\n');
    const signature = /signature="([^"]+)"/u.exec(authorization)?.[1] ?? '';
    expect(
      verify('RSA-SHA256', Buffer.from(signingString), publicKey, Buffer.from(signature, 'base64')),
    ).toBe(true);
  });

  test('lists active block and boot volumes in the configured compartment', async () => {
    const compartment = 'ocid1.compartment.oc1..test';
    const volumeRequests: URL[] = [];
    const volume = {
      id: 'ocid1.volume.oc1.iad.active',
      displayName: 'data',
      lifecycleState: 'AVAILABLE',
      compartmentId: compartment,
      sizeInGBs: 50,
    };
    const adapter = new OracleCloudStorageAdapter({
      credentials: credentials({ ...OCI_OK, oracleCompartmentId: compartment }),
      fetch: async (input) => {
        const url = new URL(input);
        if (url.pathname === '/n') return json(NAMESPACE);
        if (url.pathname === '/20160918/volumes') {
          volumeRequests.push(url);
          return url.searchParams.has('page')
            ? json([{ ...volume, id: 'ocid1.volume.oc1.iad.other', displayName: 'data2' }])
            : json([volume], 200, { 'opc-next-page': 'second+page' });
        }
        if (url.pathname === '/20160918/bootVolumes') {
          volumeRequests.push(url);
          return json([{ ...volume, id: 'ocid1.bootvolume.oc1.iad.active', displayName: 'boot' }]);
        }
        return json([]);
      },
    });

    const report = await adapter.inventory();
    expect(report.headroom).toBe('unknown');
    expect(report.resources).toMatchObject([
      { kind: 'volume', name: 'data' },
      { kind: 'volume', name: 'data2' },
      { kind: 'boot-volume', name: 'boot' },
    ]);
    expect(volumeRequests.map((url) => url.searchParams.get('compartmentId'))).toEqual([
      compartment,
      compartment,
      compartment,
    ]);
    expect(volumeRequests[1]?.searchParams.get('page')).toBe('second+page');
  });

  test('keeps available storage inventory when OCI denies access to boot volumes', async () => {
    const adapter = new OracleCloudStorageAdapter({
      credentials: credentials(OCI_OK),
      fetch: async (input) => {
        const { pathname } = new URL(input);
        if (pathname === '/n') return json(NAMESPACE);
        if (pathname.endsWith('/b')) return json(BUCKETS);
        if (pathname === '/20160918/bootVolumes') {
          return json({ code: 'NotAuthorizedOrNotFound' }, 404);
        }
        if (pathname === '/20160918/volumeBackups') return json(VOLUME_BACKUPS);
        return json([]);
      },
    });

    const report = await adapter.inventory();
    expect(report.resources.map(({ kind }) => kind)).toEqual([
      'object-storage-bucket',
      'object-storage-bucket',
      'volume-backup',
    ]);
    expect(report.warnings).toEqual([
      'Could not read OCI boot volumes. Check access or try again.',
    ]);
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new OracleCloudStorageAdapter({
      credentials: credentials({ oracleOcid: 'ocid1.tenancy.oc1..example' }),
      fetch: async () => {
        throw new Error('the API must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /oracle-cloud is not configured for "storage": missing oraclePrivateKey/,
    );
  });

  test('a Provider error surfaces the status and the message', async () => {
    const adapter = new OracleCloudStorageAdapter({
      credentials: credentials(OCI_OK),
      fetch: async () =>
        json({ code: 'NamespaceNotFound', message: 'The namespace was not found' }, 404),
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /Oracle Cloud namespace read failed with 404 .*: The namespace was not found/,
    );
  });
});
