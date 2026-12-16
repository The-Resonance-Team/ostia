import { describe, expect, test } from 'bun:test';
import { generateKeyPairSync, verify } from 'node:crypto';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { OracleCloudMonitoringAdapter } from './oracle-cloud-alarms.adapter';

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

/** Alarms as the list endpoint returns them, trimmed to what the adapter reads. */
const ALARMS = [
  {
    id: 'ocid1.alarm.oc1.iad.aaaaaaa',
    displayName: 'control-api-5xx',
    severity: 'CRITICAL',
    lifecycleState: 'ACTIVE',
    isEnabled: true,
    compartmentId: 'ocid1.tenancy.oc1..example',
  },
  {
    id: 'ocid1.alarm.oc1.iad.bbbbbbb',
    displayName: 'control-api-latency',
    severity: 'WARNING',
    lifecycleState: 'ACTIVE',
    isEnabled: true,
    compartmentId: 'ocid1.tenancy.oc1..example',
  },
];

/** Log groups as the items collection returns them, trimmed. */
const LOG_GROUPS = [
  {
    id: 'ocid1.loggroup.oc1.iad.aaaaaaa',
    displayName: 'control-app-logs',
    lifecycleState: 'ACTIVE',
    compartmentId: 'ocid1.tenancy.oc1..example',
  },
];

/** APM domains as the items collection returns them, trimmed. */
const APM_DOMAINS = [
  {
    id: 'ocid1.apmdomain.oc1.iad.aaaaaaa',
    displayName: 'control-apm',
    lifecycleState: 'ACTIVE',
    compartmentId: 'ocid1.tenancy.oc1..example',
  },
];

/** Dashboard groups as the items collection returns them, trimmed. */
const DASHBOARD_GROUPS = [
  {
    id: 'ocid1.consoledashboardgroup.oc1.iad.aaaaaaa',
    displayName: 'control-dashboards',
    lifecycleState: 'ACTIVE',
    compartmentId: 'ocid1.tenancy.oc1..example',
  },
];

/** Dashboards as the items collection returns them, trimmed. */
const DASHBOARDS = [
  {
    id: 'ocid1.consoledashboard.oc1.iad.aaaaaaa',
    displayName: 'control-overview',
    lifecycleState: 'ACTIVE',
    dashboardGroupId: 'ocid1.consoledashboardgroup.oc1.iad.aaaaaaa',
    compartmentId: 'ocid1.tenancy.oc1..example',
  },
];

/** The date the signature is computed with, so the test can verify it. */
const DATE = new Date('2026-01-02T03:04:05Z');

describe('OracleCloudMonitoringAdapter', () => {
  test('lists alarms on the telemetry host, signed, following opc-next-page', async () => {
    const requests: { url: string; host: string | null; date: string | null }[] = [];
    const adapter = new OracleCloudMonitoringAdapter({
      credentials: credentials(OCI_OK),
      date: DATE,
      fetch: async (input, init) => {
        const headers = new Headers(init?.headers);
        requests.push({ url: String(input), host: headers.get('host'), date: headers.get('date') });
        const url = new URL(String(input));
        const page = url.searchParams.get('page');
        if (url.pathname === '/20180401/alarms') {
          return page === null
            ? json(ALARMS.slice(0, 1), 200, { 'opc-next-page': 'page-2' })
            : json(ALARMS.slice(1));
        }
        if (url.pathname === '/20200531/logGroups') return json({ items: LOG_GROUPS });
        if (url.pathname === '/20210731/dashboardGroups') return json({ items: DASHBOARD_GROUPS });
        if (url.pathname === '/20210731/dashboards') return json({ items: DASHBOARDS });
        if (url.pathname === '/20200107/usage') return json({ items: [] });
        return json({ items: APM_DOMAINS });
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        { id: 'ocid1.alarm.oc1.iad.aaaaaaa', kind: 'alarm', name: 'control-api-5xx' },
        { id: 'ocid1.alarm.oc1.iad.bbbbbbb', kind: 'alarm', name: 'control-api-latency' },
        {
          id: 'ocid1.loggroup.oc1.iad.aaaaaaa',
          kind: 'log-group',
          name: 'control-app-logs',
        },
        { id: 'ocid1.apmdomain.oc1.iad.aaaaaaa', kind: 'apm-domain', name: 'control-apm' },
        {
          id: 'ocid1.consoledashboardgroup.oc1.iad.aaaaaaa',
          kind: 'dashboard-group',
          name: 'control-dashboards',
        },
        {
          id: 'ocid1.consoledashboard.oc1.iad.aaaaaaa',
          kind: 'dashboard',
          name: 'control-overview',
        },
      ],
      headroom: 'unknown',
    });
    expect(requests.map(({ url }) => url).sort()).toEqual(
      [
        'https://telemetry.us-ashburn-1.oraclecloud.com/20180401/alarms?compartmentId=ocid1.tenancy.oc1..example&limit=100',
        'https://telemetry.us-ashburn-1.oraclecloud.com/20180401/alarms?compartmentId=ocid1.tenancy.oc1..example&limit=100&page=page-2',
        'https://logging.us-ashburn-1.oci.oraclecloud.com/20200531/logGroups?compartmentId=ocid1.tenancy.oc1..example&limit=100',
        'https://apm-cp.us-ashburn-1.oci.oraclecloud.com/20200630/apmDomains?compartmentId=ocid1.tenancy.oc1..example&limit=100',
        'https://dashboard.us-ashburn-1.oci.oraclecloud.com/20210731/dashboardGroups?compartmentId=ocid1.tenancy.oc1..example&limit=100',
        'https://dashboard.us-ashburn-1.oci.oraclecloud.com/20210731/dashboards?dashboardGroupId=ocid1.consoledashboardgroup.oc1.iad.aaaaaaa&limit=100',
        'https://usageapi.us-ashburn-1.oci.oraclecloud.com/20200107/usage',
      ].sort(),
    );
    expect(requests.map(({ host }) => host).sort()).toEqual(
      [
        'telemetry.us-ashburn-1.oraclecloud.com',
        'telemetry.us-ashburn-1.oraclecloud.com',
        'logging.us-ashburn-1.oci.oraclecloud.com',
        'apm-cp.us-ashburn-1.oci.oraclecloud.com',
        'dashboard.us-ashburn-1.oci.oraclecloud.com',
        'dashboard.us-ashburn-1.oci.oraclecloud.com',
        'usageapi.us-ashburn-1.oci.oraclecloud.com',
      ].sort(),
    );
    expect(requests.every(({ date }) => date === DATE.toUTCString())).toBe(true);
    expect(adapter.provider).toBe('oracle-cloud');
    expect(adapter.capability).toBe('monitoring');
  });

  test('the Authorization header carries a signature the public key verifies', async () => {
    let authorization = '';
    let signingUrl = '';
    const adapter = new OracleCloudMonitoringAdapter({
      credentials: credentials(OCI_OK),
      date: DATE,
      fetch: async (input, init) => {
        // Keep the first GET: the usage POST that follows signs a body.
        if (authorization === '') {
          authorization = new Headers(init?.headers).get('authorization') ?? '';
          signingUrl = String(input);
        }
        return json({ items: [] });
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
    const adapter = new OracleCloudMonitoringAdapter({
      credentials: credentials({ oracleOcid: 'ocid1.tenancy.oc1..example' }),
      fetch: async () => {
        throw new Error('the API must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /oracle-cloud is not configured for "monitoring": missing oraclePrivateKey/,
    );
  });

  test('keeps monitoring inventory available when the billing request is denied', async () => {
    const adapter = new OracleCloudMonitoringAdapter({
      credentials: credentials(OCI_OK),
      fetch: async (input) => {
        const { pathname } = new URL(input);
        if (pathname === '/20200107/usage') return json({}, 403);
        return json({ items: pathname === '/20180401/alarms' ? ALARMS : [] });
      },
    });
    const result = await adapter.inventory();
    expect(result.resources.map(({ kind }) => kind)).toEqual(['alarm', 'alarm']);
    expect(result.warnings).toEqual([expect.stringContaining('OCI billing data is unavailable')]);
  });

  test('a Provider error surfaces the status and the message', async () => {
    const adapter = new OracleCloudMonitoringAdapter({
      credentials: credentials(OCI_OK),
      fetch: async (input) =>
        new URL(input).pathname === '/20180401/alarms'
          ? json({ code: 'NotAuthorizedOrNotFound', message: 'Authorization failed' }, 404)
          : json({ items: [] }),
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /Oracle Cloud alarm list failed with 404 .*: Authorization failed/,
    );
  });
});
