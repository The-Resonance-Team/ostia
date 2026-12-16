import { describe, expect, test } from 'bun:test';
import { generateKeyPairSync, verify } from 'node:crypto';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { OracleCloudComputeAdapter } from './oracle-cloud-instances.adapter';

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

/** Instances as the list endpoint returns them, trimmed to what the adapter reads. */
const INSTANCES = [
  {
    id: 'ocid1.instance.oc1.iad.aaaaaaa',
    displayName: 'control-api',
    lifecycleState: 'RUNNING',
    shape: 'VM.Standard.A1.Flex',
    compartmentId: 'ocid1.tenancy.oc1..example',
  },
  {
    id: 'ocid1.instance.oc1.iad.bbbbbbb',
    displayName: 'control-web',
    lifecycleState: 'RUNNING',
    shape: 'VM.Standard.E4.Flex',
    compartmentId: 'ocid1.tenancy.oc1..example',
  },
];

/** The date the signature is computed with, so the test can verify it. */
const DATE = new Date('2026-01-02T03:04:05Z');

describe('OracleCloudComputeAdapter', () => {
  test('lists instances with an OCI request signature and follows opc-next-page', async () => {
    const requests: {
      url: string;
      host: string | null;
      date: string | null;
      authorization: string | null;
    }[] = [];
    const adapter = new OracleCloudComputeAdapter({
      credentials: credentials(OCI_OK),
      date: DATE,
      fetch: async (input, init) => {
        const headers = new Headers(init?.headers);
        requests.push({
          url: String(input),
          host: headers.get('host'),
          date: headers.get('date'),
          authorization: headers.get('authorization'),
        });
        const page = new URL(String(input)).searchParams.get('page');
        return page === null
          ? json(INSTANCES.slice(0, 1), 200, { 'opc-next-page': 'page-2' })
          : json(INSTANCES.slice(1));
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        { id: 'ocid1.instance.oc1.iad.aaaaaaa', kind: 'compute-instance', name: 'control-api' },
        { id: 'ocid1.instance.oc1.iad.bbbbbbb', kind: 'compute-instance', name: 'control-web' },
      ],
      headroom: 'unknown',
    });
    expect(requests.map(({ url }) => url)).toEqual([
      'https://iaas.us-ashburn-1.oraclecloud.com/20160918/instances?compartmentId=ocid1.tenancy.oc1..example&limit=100',
      'https://iaas.us-ashburn-1.oraclecloud.com/20160918/instances?compartmentId=ocid1.tenancy.oc1..example&limit=100&page=page-2',
    ]);
    expect(requests.every(({ host }) => host === 'iaas.us-ashburn-1.oraclecloud.com')).toBe(true);
    expect(requests.every(({ date }) => date === DATE.toUTCString())).toBe(true);
    expect(adapter.provider).toBe('oracle-cloud');
    expect(adapter.capability).toBe('compute');
  });

  test('the Authorization header carries a signature the public key verifies', async () => {
    let authorization = '';
    let signingUrl = '';
    const adapter = new OracleCloudComputeAdapter({
      credentials: credentials(OCI_OK),
      date: DATE,
      fetch: async (input, init) => {
        authorization = new Headers(init?.headers).get('authorization') ?? '';
        signingUrl = String(input);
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
    expect(authorization).toContain('Signature version="1"');
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new OracleCloudComputeAdapter({
      credentials: credentials({ oracleOcid: 'ocid1.tenancy.oc1..example' }),
      fetch: async () => {
        throw new Error('the API must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /oracle-cloud is not configured for "compute": missing oraclePrivateKey/,
    );
  });

  test('a Provider error surfaces the status and the message', async () => {
    const adapter = new OracleCloudComputeAdapter({
      credentials: credentials(OCI_OK),
      fetch: async () => json({ code: 'NotAuthorizedOrNotFound', message: 'Not authorized' }, 403),
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /Oracle Cloud instance list failed with 403 .*: Not authorized/,
    );
  });
});
