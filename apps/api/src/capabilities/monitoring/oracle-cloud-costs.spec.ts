import { describe, expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import { listOracleCloudCosts } from './oracle-cloud-costs';

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

/** A throwaway RSA key pair: the private key signs. */
const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const SIGNED = {
  oracleOcid: 'ocid1.tenancy.oc1..example',
  oracleUserOcid: 'ocid1.user.oc1..example',
  oracleFingerprint: 'aa:bb:cc:dd:ee:ff:00:11:22:33:44:55:66:77:88:99',
  oraclePrivateKey: privateKey,
  oracleRegion: 'ap-singapore-1',
};

const DATE = new Date('2026-12-14T10:00:00Z');

/** Cost lines as the usage endpoint returns them, trimmed. */
const COSTS = [
  {
    service: 'NoSQL Database',
    skuName: 'NoSQL Storage',
    computedAmount: 0.13,
    currency: 'SGD',
    timeUsageStarted: '2026-12-12T00:00:00Z',
  },
  {
    service: 'Oracle Functions',
    skuName: 'Function Invocations',
    computedAmount: 0,
    currency: 'SGD',
    timeUsageStarted: '2026-12-12T00:00:00Z',
  },
];

describe('listOracleCloudCosts', () => {
  test('reads the usage report on the usageapi host, signed POST, following opc-next-page', async () => {
    const requests: {
      url: string;
      method: string | undefined;
      body: string | undefined;
      host: string | null;
      date: string | null;
    }[] = [];
    const resources = await listOracleCloudCosts({
      signed: SIGNED,
      tenancy: 'ocid1.tenancy.oc1..example',
      date: DATE,
      fetch: async (input, init) => {
        const headers = new Headers(init?.headers);
        requests.push({
          url: String(input),
          method: init?.method,
          body: init?.body as string | undefined,
          host: headers.get('host'),
          date: headers.get('date'),
        });
        return new URL(input).searchParams.get('page') === null
          ? json({ items: COSTS.slice(0, 1) }, 200, { 'opc-next-page': 'page-2' })
          : json({ items: COSTS.slice(1) });
      },
    });

    expect(resources).toEqual([
      {
        id: 'NoSQL Database:NoSQL Storage:2026-12-12:SGD:0.13',
        kind: 'cost',
        name: 'NoSQL Database NoSQL Storage 2026-12-12 0.13 SGD',
      },
      {
        id: 'Oracle Functions:Function Invocations:2026-12-12:SGD:0',
        kind: 'cost',
        name: 'Oracle Functions Function Invocations 2026-12-12 0 SGD',
      },
    ]);
    expect(requests.map(({ url }) => url)).toEqual([
      'https://usageapi.ap-singapore-1.oci.oraclecloud.com/20200107/usage',
      'https://usageapi.ap-singapore-1.oci.oraclecloud.com/20200107/usage?page=page-2',
    ]);
    expect(requests.every(({ method }) => method === 'POST')).toBe(true);
    expect(
      requests.every(({ host }) => host === 'usageapi.ap-singapore-1.oci.oraclecloud.com'),
    ).toBe(true);
    expect(requests.every(({ date }) => date === DATE.toUTCString())).toBe(true);
    const first = JSON.parse(requests[0]!.body!) as Record<string, unknown>;
    expect(first.tenantId).toBe('ocid1.tenancy.oc1..example');
    expect(first.granularity).toBe('DAILY');
    expect(first.queryType).toBe('COST');
    expect(first.groupBy).toEqual(['service', 'skuName', 'currency']);
    expect(first.timeUsageEnded).toBe('2026-12-14T00:00:00.000Z');
    expect(first.timeUsageStarted).toBe('2026-11-14T00:00:00.000Z');
    expect(requests[1]!.body).toBe(requests[0]!.body);
  });
});
