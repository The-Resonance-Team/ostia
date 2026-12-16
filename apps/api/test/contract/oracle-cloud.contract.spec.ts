import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import { HttpClient } from '@nestjs/http-client';
import { OracleCloudComputeAdapter } from '../../src/capabilities/compute/oracle-cloud-instances.adapter';
import { OracleCloudDatabaseAdapter } from '../../src/capabilities/database/oracle-cloud-databases.adapter';
import { OracleCloudMonitoringAdapter } from '../../src/capabilities/monitoring/oracle-cloud-alarms.adapter';
import { OracleCloudNetworkAdapter } from '../../src/capabilities/network/oracle-cloud-vcn.adapter';
import { OracleCloudStorageAdapter } from '../../src/capabilities/storage/oracle-cloud-buckets.adapter';
import { OciOnsNotificationAdapter } from '../../src/notifications/oci-ons.adapter';
import { tableCredentials } from '../support/credentials';
import { serveFake, type FakeServer } from '../support/fake-server';
import {
  DEFAULT_ONS_TOPIC,
  DEFAULT_TENANCY,
  fakeOracleCloud,
  WORK_ONS_TOPIC,
  WORK_TENANCY,
} from '../support/fakes/oracle-cloud';

/** A throwaway RSA key pair: OCI's signature is RSA-SHA256 over the signed headers. */
const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const REGION = 'us-ashburn-1';
const fingerprint = (account: string) => `aa:bb:${account}:ff:00:11:22:33:44:55:66:77:88:99`;

/** Every OCI Credential field for one Account and Capability. */
const accountFields = (account: string, tenancy: string, topic: string) => ({
  oracleOcid: tenancy,
  oracleUserOcid: `ocid1.user.oc1..${account}`,
  oracleFingerprint: fingerprint(account),
  oraclePrivateKey: privateKey,
  oracleRegion: REGION,
  oracleOnsTopicId: topic,
});

// Two accounts of one Provider: each tenancy must see only its own resources.
const credentials = tableCredentials({
  default: accountFields('default', DEFAULT_TENANCY, DEFAULT_ONS_TOPIC),
  work: accountFields('work', WORK_TENANCY, WORK_ONS_TOPIC),
});

/**
 * The ONS adapter reads Credentials through the CredentialAdapters class,
 * which takes the Provider first; this adapts the same table to that shape.
 */
const onsCredentials = (table: ReturnType<typeof tableCredentials>) =>
  ({
    get: (_provider: string, feature: 'notifications', account?: string) =>
      table.get(feature, account),
    isConfigured: (_provider: string, feature: 'notifications', account?: string) =>
      table.isConfigured(feature, account),
  }) as never;

describe('Oracle Cloud contract (every served capability, two accounts)', () => {
  let fake: FakeServer;
  let oci: ReturnType<typeof fakeOracleCloud>;
  let notifications: OciOnsNotificationAdapter;

  beforeAll(() => {
    oci = fakeOracleCloud();
    fake = serveFake(oci);
    // The ONS adapter goes through the Nest HTTP client, given the fake's fetch.
    const http = new HttpClient({ fetch: fake.fetch as typeof globalThis.fetch });
    notifications = new OciOnsNotificationAdapter(onsCredentials(credentials), http);
  });

  afterAll(() => {
    fake.stop();
  });

  const storage = () => new OracleCloudStorageAdapter({ credentials, fetch: fake.fetch });
  const compute = () => new OracleCloudComputeAdapter({ credentials, fetch: fake.fetch });
  const network = () => new OracleCloudNetworkAdapter({ credentials, fetch: fake.fetch });
  const database = () => new OracleCloudDatabaseAdapter({ credentials, fetch: fake.fetch });
  const monitoring = () => new OracleCloudMonitoringAdapter({ credentials, fetch: fake.fetch });

  const names = async (
    adapter: { inventory(account?: string): Promise<{ resources: readonly { name?: string }[] }> },
    account: string,
  ) => (await adapter.inventory(account)).resources.map((resource) => resource.name);

  test.each(['default', 'work'])('account %s stores its own buckets', async (account) => {
    const report = await storage().inventory(account);
    expect(report.headroom).toBe('unknown');
    expect(
      report.resources.every(
        (resource) => resource.kind === 'object-storage-bucket' || resource.kind.endsWith('backup'),
      ),
    ).toBe(true);
    const expected =
      account === 'default'
        ? ['control-assets', 'control-backups', 'control-logs']
        : ['payroll-assets'];
    const buckets = report.resources.filter(
      (resource) => resource.kind === 'object-storage-bucket',
    );
    expect(buckets.map((resource) => resource.name)).toEqual(expected);
    const backups = report.resources.filter((resource) => resource.kind.endsWith('backup'));
    const expectedBackups =
      account === 'default'
        ? ['control-data-20261201', 'control-data-20261208', 'control-boot-20261208']
        : ['payroll-data-20261208'];
    expect(backups.map((resource) => resource.name)).toEqual(expectedBackups);
  });

  test.each(['default', 'work'])('account %s computes its own instances', async (account) => {
    const report = await compute().inventory(account);
    expect(report.resources.every((resource) => resource.kind === 'compute-instance')).toBe(true);
    const expected =
      account === 'default' ? ['control-api', 'control-web', 'control-worker'] : ['payroll-api'];
    expect(report.resources.map((resource) => resource.name)).toEqual(expected);
  });

  test.each(['default', 'work'])('account %s networks its own resources', async (account) => {
    const report = await network().inventory(account);
    const byKind = (kind: string) =>
      report.resources
        .filter((resource) => resource.kind === kind)
        .map((resource) => resource.name);
    if (account === 'default') {
      expect(byKind('vcn')).toEqual(['control-vcn']);
      expect(byKind('load-balancer')).toEqual(['control-lb']);
      expect(byKind('network-load-balancer')).toEqual(['control-nlb']);
      expect(byKind('ipsec-connection')).toEqual(['control-vpn']);
      expect(byKind('bastion')).toEqual(['control-bastion']);
    } else {
      expect(byKind('vcn')).toEqual(['workload-vcn']);
      expect(byKind('load-balancer')).toEqual(['payroll-lb']);
      expect(byKind('network-load-balancer')).toEqual(['payroll-nlb']);
      expect(byKind('ipsec-connection')).toEqual(['payroll-vpn']);
      expect(byKind('bastion')).toEqual([]);
    }
  });

  test.each(['default', 'work'])('account %s owns its databases', async (account) => {
    const report = await database().inventory(account);
    const byKind = (kind: string) =>
      report.resources
        .filter((resource) => resource.kind === kind)
        .map((resource) => resource.name);
    if (account === 'default') {
      expect(byKind('autonomous-database')).toEqual([
        'control-adb',
        'control-analytics',
        'control-reporting',
      ]);
      expect(byKind('mysql-db-system')).toEqual(['control-mysql']);
      expect(byKind('nosql-table')).toEqual(['control-kv', 'control-sessions', 'control-events']);
    } else {
      expect(byKind('autonomous-database')).toEqual(['payroll-adb']);
      expect(byKind('mysql-db-system')).toEqual(['payroll-mysql']);
      expect(byKind('nosql-table')).toEqual(['payroll-kv']);
    }
  });

  test.each(['default', 'work'])(
    'account %s creates, lists and destroys a NoSQL table',
    async (account) => {
      const adapter = database();
      const name = `qa_contract_${account}`;
      const created = await adapter.provision(
        { action: 'create', kind: 'nosql-table', name },
        account,
      );
      expect(created).toEqual({
        kind: 'nosql-table',
        name,
        action: 'create',
        resourceId: expect.stringContaining('ocid1.nosqltable.'),
      });
      const listed = async () =>
        (await adapter.inventory(account)).resources
          .filter((resource) => resource.kind === 'nosql-table')
          .map((resource) => resource.name);
      expect(await listed()).toContain(name);

      const destroyed = await adapter.provision(
        { action: 'destroy', kind: 'nosql-table', name },
        account,
      );
      expect(destroyed).toEqual({ kind: 'nosql-table', name, action: 'destroy' });
      expect(await listed()).not.toContain(name);
    },
  );

  test.each(['default', 'work'])('account %s monitors its own resources', async (account) => {
    const report = await monitoring().inventory(account);
    const byKind = (kind: string) =>
      report.resources
        .filter((resource) => resource.kind === kind)
        .map((resource) => resource.name);
    if (account === 'default') {
      expect(byKind('alarm')).toEqual([
        'control-api-5xx',
        'control-api-latency',
        'control-api-errors',
      ]);
      expect(byKind('log-group')).toEqual(['control-app-logs', 'control-audit-logs']);
      expect(byKind('apm-domain')).toEqual(['control-apm']);
      expect(byKind('dashboard-group')).toEqual(['control-dashboards']);
      expect(byKind('dashboard')).toEqual(['control-overview']);
    } else {
      expect(byKind('alarm')).toEqual(['payroll-5xx']);
      expect(byKind('log-group')).toEqual(['payroll-logs']);
      expect(byKind('apm-domain')).toEqual(['payroll-apm']);
      expect(byKind('dashboard-group')).toEqual(['payroll-dashboards']);
      expect(byKind('dashboard')).toEqual(['payroll-overview']);
    }
  });

  test('follows opc-next-page until the last page, losing and repeating nothing', async () => {
    const before = fake.requests.length;
    const report = await compute().inventory('default');
    // 3 instances at the fake's 2-item page cap: exactly the seeded ones.
    expect(report.resources).toHaveLength(3);
    expect(new Set(report.resources.map((resource) => resource.id)).size).toBe(3);
    const instancePages = fake.requests
      .slice(before)
      .filter((request) => request.path === '/20160918/instances');
    expect(instancePages).toHaveLength(2);
  });

  test('two accounts stay isolated across every capability', async () => {
    const adapters = [storage(), compute(), network(), database(), monitoring()];
    const [defaultNames, workNames] = await Promise.all([
      Promise.all(adapters.map((adapter) => names(adapter, 'default'))).then((lists) =>
        lists.flat(),
      ),
      Promise.all(adapters.map((adapter) => names(adapter, 'work'))).then((lists) => lists.flat()),
    ]);
    // No resource name appears in both tenancies' inventories.
    expect(defaultNames.filter((name) => workNames.includes(name))).toEqual([]);
    expect(defaultNames).toContain('control-api');
    expect(workNames).toEqual([
      'payroll-assets',
      'payroll-data-20261208',
      'payroll-api',
      'workload-vcn',
      'payroll-lb',
      'payroll-nlb',
      'payroll-vpn',
      'payroll-adb',
      'payroll-mysql',
      'payroll-kv',
      'payroll-5xx',
      'payroll-logs',
      'payroll-apm',
      'payroll-dashboards',
      'payroll-overview',
      'Monitoring Metrics Ingest control-work 2026-12-01 0.42 USD',
      'Object Storage Standard Storage control-work 2026-12-01 1.17 USD',
    ]);
  });

  test('a missing or malformed signature is a 401, not an empty list', async () => {
    const missing = new OracleCloudComputeAdapter({
      credentials: tableCredentials({
        default: {
          ...accountFields('default', DEFAULT_TENANCY, DEFAULT_ONS_TOPIC),
          oraclePrivateKey: '',
        },
      }),
      fetch: fake.fetch,
    });
    await expect(missing.inventory()).rejects.toThrow(/missing oraclePrivateKey/u);

    const malformed = (input: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      headers.set('authorization', 'Signature version="1",keyId="broken"');
      return fake.fetch(input, { ...init, headers });
    };
    const wrong = new OracleCloudComputeAdapter({
      credentials,
      fetch: malformed,
    });
    await expect(wrong.inventory()).rejects.toThrow(/401|NotAuthenticated/u);
  });

  test('an unknown tenancy is a 401 for every service', async () => {
    const stranger = tableCredentials({
      default: accountFields('stranger', 'ocid1.tenancy.oc1..stranger', DEFAULT_ONS_TOPIC),
    });
    await expect(
      new OracleCloudComputeAdapter({ credentials: stranger, fetch: fake.fetch }).inventory(),
    ).rejects.toThrow(/401/u);
    await expect(
      new OracleCloudStorageAdapter({ credentials: stranger, fetch: fake.fetch }).inventory(),
    ).rejects.toThrow(/401/u);
    await expect(
      new OracleCloudMonitoringAdapter({ credentials: stranger, fetch: fake.fetch }).inventory(),
    ).rejects.toThrow(/401/u);
  });

  test.each(['default', 'work'])('account %s publishes to its own ONS topic', async (account) => {
    const result = await notifications.send({ message: `deploy finished for ${account}` }, account);
    expect(result.delivery).toStartWith('ons-');
    const published = oci.published(account === 'default' ? DEFAULT_TENANCY : WORK_TENANCY);
    expect(published.map((message) => message.body)).toContain(`deploy finished for ${account}`);
    expect(published.every((message) => message.title === 'Control center notification')).toBe(
      true,
    );
    const other = oci.published(account === 'default' ? WORK_TENANCY : DEFAULT_TENANCY);
    expect(other.map((message) => message.body)).not.toContain(`deploy finished for ${account}`);
  });

  test('a publish to an unknown topic is a 404, not a fake success', async () => {
    const unknown = tableCredentials({
      default: accountFields('default', DEFAULT_TENANCY, 'ocid1.onstopic.oc1.iad.nope'),
    });
    const http = new HttpClient({ fetch: fake.fetch as typeof globalThis.fetch });
    const adapter = new OciOnsNotificationAdapter(onsCredentials(unknown), http);
    await expect(adapter.send({ message: 'hello' })).rejects.toThrow(/404/u);
  });
});
