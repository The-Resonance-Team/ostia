import { describe, expect, test } from 'bun:test';
import { generateKeyPairSync, verify } from 'node:crypto';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { OracleCloudNetworkAdapter } from './oracle-cloud-vcn.adapter';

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

/** VCNs as the list endpoint returns them, trimmed to the fields adapters read. */
const VCNS = [
  {
    id: 'ocid1.vcn.oc1.iad.aaaaaaa',
    displayName: 'control-vcn',
    lifecycleState: 'AVAILABLE',
    cidrBlocks: ['10.0.0.0/16'],
    compartmentId: 'ocid1.tenancy.oc1..example',
  },
  {
    id: 'ocid1.vcn.oc1.iad.bbbbbbb',
    displayName: 'workload-vcn',
    lifecycleState: 'AVAILABLE',
    cidrBlocks: ['10.1.0.0/16'],
    compartmentId: 'ocid1.tenancy.oc1..example',
  },
];

/** Load Balancers as the list endpoint returns them, trimmed. */
const LOAD_BALANCERS = [
  {
    id: 'ocid1.loadbalancer.oc1.iad.aaaaaaa',
    displayName: 'control-lb',
    lifecycleState: 'ACTIVE',
    compartmentId: 'ocid1.tenancy.oc1..example',
  },
];

/** Network Load Balancers as the items collection returns them, trimmed. */
const NETWORK_LOAD_BALANCERS = [
  {
    id: 'ocid1.networkloadbalancer.oc1.iad.aaaaaaa',
    displayName: 'control-nlb',
    lifecycleState: 'ACTIVE',
    compartmentId: 'ocid1.tenancy.oc1..example',
  },
];

/** IPSec connections as the list endpoint returns them, trimmed. */
const IPSEC_CONNECTIONS = [
  {
    id: 'ocid1.ipsecconnection.oc1.iad.aaaaaaa',
    displayName: 'control-vpn',
    lifecycleState: 'AVAILABLE',
    compartmentId: 'ocid1.tenancy.oc1..example',
  },
];

/** Bastions as the items collection returns them, trimmed. */
const BASTIONS = [
  {
    id: 'ocid1.bastion.oc1.iad.aaaaaaa',
    name: 'control-bastion',
    lifecycleState: 'ACTIVE',
    compartmentId: 'ocid1.tenancy.oc1..example',
  },
];

/** The date the signature is computed with, so the test can verify it. */
const DATE = new Date('2026-01-02T03:04:05Z');

describe('OracleCloudNetworkAdapter', () => {
  test('lists VCNs with an OCI request signature and follows opc-next-page', async () => {
    const requests: {
      url: string;
      host: string | null;
      date: string | null;
      authorization: string | null;
    }[] = [];
    const adapter = new OracleCloudNetworkAdapter({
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
        const url = new URL(String(input));
        const page = url.searchParams.get('page');
        if (url.pathname === '/20160918/vcns') {
          return page === null
            ? json(VCNS.slice(0, 1), 200, { 'opc-next-page': 'page-2' })
            : json(VCNS.slice(1));
        }
        if (url.pathname === '/20170115/loadBalancers') return json(LOAD_BALANCERS);
        if (url.pathname === '/20160918/ipsecConnections') return json(IPSEC_CONNECTIONS);
        if (url.pathname === '/20210331/bastions') return json({ items: BASTIONS });
        return json({ items: NETWORK_LOAD_BALANCERS });
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        { id: 'ocid1.vcn.oc1.iad.aaaaaaa', kind: 'vcn', name: 'control-vcn' },
        { id: 'ocid1.vcn.oc1.iad.bbbbbbb', kind: 'vcn', name: 'workload-vcn' },
        { id: 'ocid1.loadbalancer.oc1.iad.aaaaaaa', kind: 'load-balancer', name: 'control-lb' },
        {
          id: 'ocid1.networkloadbalancer.oc1.iad.aaaaaaa',
          kind: 'network-load-balancer',
          name: 'control-nlb',
        },
        {
          id: 'ocid1.ipsecconnection.oc1.iad.aaaaaaa',
          kind: 'ipsec-connection',
          name: 'control-vpn',
        },
        { id: 'ocid1.bastion.oc1.iad.aaaaaaa', kind: 'bastion', name: 'control-bastion' },
      ],
      headroom: 'unknown',
    });
    expect(requests.map(({ url }) => url)).toEqual([
      'https://iaas.us-ashburn-1.oraclecloud.com/20160918/vcns?compartmentId=ocid1.tenancy.oc1..example&limit=100',
      'https://iaas.us-ashburn-1.oraclecloud.com/20160918/vcns?compartmentId=ocid1.tenancy.oc1..example&limit=100&page=page-2',
      'https://iaas.us-ashburn-1.oraclecloud.com/20170115/loadBalancers?compartmentId=ocid1.tenancy.oc1..example&limit=100',
      'https://network-load-balancer-api.us-ashburn-1.oci.oraclecloud.com/20200501/networkLoadBalancers?compartmentId=ocid1.tenancy.oc1..example&limit=100',
      'https://iaas.us-ashburn-1.oraclecloud.com/20160918/ipsecConnections?compartmentId=ocid1.tenancy.oc1..example&limit=100',
      'https://bastion.us-ashburn-1.oci.oraclecloud.com/20210331/bastions?compartmentId=ocid1.tenancy.oc1..example&limit=100',
    ]);
    expect(requests.every(({ date }) => date === DATE.toUTCString())).toBe(true);
    expect(adapter.provider).toBe('oracle-cloud');
    expect(adapter.capability).toBe('network');
  });

  test('the Authorization header carries a signature the public key verifies', async () => {
    let authorization = '';
    let signingUrl = '';
    const adapter = new OracleCloudNetworkAdapter({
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
    expect(authorization).toContain(
      'keyId="ocid1.tenancy.oc1..example/ocid1.user.oc1..example/aa:bb:cc:dd:ee:ff:00:11:22:33:44:55:66:77:88:99"',
    );
    expect(authorization).toContain('algorithm="rsa-sha256"');
    expect(authorization).toContain('headers="(request-target) host date"');
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new OracleCloudNetworkAdapter({
      credentials: credentials({ oracleOcid: 'ocid1.tenancy.oc1..example' }),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /oracle-cloud is not configured for "network": missing oraclePrivateKey/,
    );
  });

  test('a missing region is a clear not-configured error', async () => {
    const saved = process.env.ORACLE_REGION;
    delete process.env.ORACLE_REGION;
    try {
      const adapter = new OracleCloudNetworkAdapter({
        credentials: credentials({
          oracleOcid: 'ocid1.tenancy.oc1..example',
          oraclePrivateKey: privateKey,
        }),
        fetch: async () => {
          throw new Error('the network must not be touched');
        },
      });

      await expect(adapter.inventory()).rejects.toThrow(
        /oracle-cloud is not configured for "network": missing oracleRegion/,
      );
    } finally {
      if (saved !== undefined) process.env.ORACLE_REGION = saved;
    }
  });

  test('a Provider error surfaces the status and the message', async () => {
    const adapter = new OracleCloudNetworkAdapter({
      credentials: credentials(OCI_OK),
      fetch: async () =>
        json(
          {
            code: 'NotAuthorizedOrNotFound',
            message: 'Authorization failed or requested resource not found',
          },
          404,
        ),
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /Oracle Cloud VCN list failed with 404 .*: Authorization failed or requested resource not found/,
    );
  });
});
