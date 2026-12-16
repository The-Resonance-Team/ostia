import { describe, expect, test } from 'bun:test';
import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { OracleCloudDatabaseAdapter } from './oracle-cloud-databases.adapter';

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

/** One request the test fetch answered, as the adapter sent it. */
type RecordedRequest = {
  method: string;
  url: string;
  headers: Headers;
  body?: string;
};

function record(input: string, init?: RequestInit): RecordedRequest {
  return {
    method: init?.method ?? 'GET',
    url: String(input),
    headers: new Headers(init?.headers),
    body: typeof init?.body === 'string' ? init.body : undefined,
  };
}

/** The OCI signing string of one recorded request, rebuilt from what it sent. */
function signingString({ method, url, headers }: RecordedRequest): string {
  const authorization = headers.get('authorization') ?? '';
  const names = /headers="([^"]+)"/u.exec(authorization)?.[1]?.split(' ') ?? [];
  const target = new URL(url);
  return names
    .map((name) =>
      name === '(request-target)'
        ? `(request-target): ${method.toLowerCase()} ${target.pathname}${target.search}`
        : `${name}: ${headers.get(name)}`,
    )
    .join('\n');
}

/** Whether one recorded request's signature verifies with the public key. */
function signatureVerifies(request: RecordedRequest): boolean {
  const authorization = request.headers.get('authorization') ?? '';
  const signature = /signature="([^"]+)"/u.exec(authorization)?.[1] ?? '';
  return verify(
    'RSA-SHA256',
    Buffer.from(signingString(request)),
    publicKey,
    Buffer.from(signature, 'base64'),
  );
}

const OCI_OK = {
  oracleOcid: 'ocid1.tenancy.oc1..example',
  oracleUserOcid: 'ocid1.user.oc1..example',
  oracleFingerprint: 'aa:bb:cc:dd:ee:ff:00:11:22:33:44:55:66:77:88:99',
  oraclePrivateKey: privateKey,
  oracleRegion: 'us-ashburn-1',
};

/** Autonomous Databases as the list endpoint returns them, trimmed to what the adapter reads. */
const AUTONOMOUS_DATABASES = [
  {
    id: 'ocid1.autonomousdatabase.oc1.iad.aaaaaaa',
    displayName: 'control-adb',
    dbName: 'CONTROL',
    lifecycleState: 'AVAILABLE',
    compartmentId: 'ocid1.tenancy.oc1..example',
  },
];

/** MySQL DB systems as the list endpoint returns them, trimmed to what the adapter reads. */
const MYSQL_DB_SYSTEMS = [
  {
    id: 'ocid1.mysqldbsystem.oc1.iad.bbbbbbb',
    displayName: 'control-mysql',
    lifecycleState: 'ACTIVE',
    compartmentId: 'ocid1.tenancy.oc1..example',
  },
];

/** NoSQL tables as the list endpoint returns them: wrapped in an object. */
const NOSQL_TABLES = [
  {
    id: 'ocid1.nosqltable.oc1.iad.ccccccc',
    name: 'control-kv',
    lifecycleState: 'ACTIVE',
    compartmentId: 'ocid1.tenancy.oc1..example',
  },
];

/** The date the signature is computed with, so the test can verify it. */
const DATE = new Date('2026-01-02T03:04:05Z');

describe('OracleCloudDatabaseAdapter', () => {
  test('lists Autonomous Databases and MySQL DB systems, signed, following opc-next-page', async () => {
    const requests: { url: string; authorization: string | null }[] = [];
    const adapter = new OracleCloudDatabaseAdapter({
      credentials: credentials(OCI_OK),
      date: DATE,
      fetch: async (input, init) => {
        const url = String(input);
        requests.push({ url, authorization: new Headers(init?.headers).get('authorization') });
        const page = new URL(url).searchParams.get('page');
        if (url.includes('/autonomousDatabases')) {
          return page === null
            ? json(AUTONOMOUS_DATABASES, 200, { 'opc-next-page': 'adb-page-2' })
            : json([]);
        }
        if (url.includes('/tables')) return json({ items: NOSQL_TABLES });
        return json(MYSQL_DB_SYSTEMS);
      },
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        {
          id: 'ocid1.autonomousdatabase.oc1.iad.aaaaaaa',
          kind: 'autonomous-database',
          name: 'control-adb',
        },
        {
          id: 'ocid1.mysqldbsystem.oc1.iad.bbbbbbb',
          kind: 'mysql-db-system',
          name: 'control-mysql',
        },
        {
          id: 'ocid1.nosqltable.oc1.iad.ccccccc',
          kind: 'nosql-table',
          name: 'control-kv',
        },
      ],
      headroom: 'unknown',
    });
    expect(requests.map(({ url }) => url)).toEqual([
      'https://database.us-ashburn-1.oraclecloud.com/20160918/autonomousDatabases?compartmentId=ocid1.tenancy.oc1..example&limit=100',
      'https://database.us-ashburn-1.oraclecloud.com/20160918/autonomousDatabases?compartmentId=ocid1.tenancy.oc1..example&limit=100&page=adb-page-2',
      'https://mysql.us-ashburn-1.ocp.oraclecloud.com/20190415/dbSystems?compartmentId=ocid1.tenancy.oc1..example&limit=100',
      'https://nosql.us-ashburn-1.oci.oraclecloud.com/20190828/tables?compartmentId=ocid1.tenancy.oc1..example&limit=100',
    ]);
    expect(
      requests.every(({ authorization }) => authorization?.startsWith('Signature version="1"')),
    ).toBe(true);
    expect(adapter.provider).toBe('oracle-cloud');
    expect(adapter.capability).toBe('database');
  });

  test('the MySQL request signature verifies with the public key', async () => {
    let signingUrl = '';
    let authorization = '';
    const adapter = new OracleCloudDatabaseAdapter({
      credentials: credentials(OCI_OK),
      date: DATE,
      fetch: async (input, init) => {
        const url = String(input);
        if (url.includes('/dbSystems')) {
          signingUrl = url;
          authorization = new Headers(init?.headers).get('authorization') ?? '';
          return json([]);
        }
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

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new OracleCloudDatabaseAdapter({
      credentials: credentials({ oracleOcid: 'ocid1.tenancy.oc1..example' }),
      fetch: async () => {
        throw new Error('the API must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /oracle-cloud is not configured for "database": missing oraclePrivateKey/,
    );
  });

  test('a missing region is a clear not-configured error', async () => {
    const saved = process.env.ORACLE_REGION;
    delete process.env.ORACLE_REGION;
    try {
      const adapter = new OracleCloudDatabaseAdapter({
        credentials: credentials({
          oracleOcid: 'ocid1.tenancy.oc1..example',
          oraclePrivateKey: privateKey,
        }),
        fetch: async () => {
          throw new Error('the API must not be touched');
        },
      });

      await expect(adapter.inventory()).rejects.toThrow(
        /oracle-cloud is not configured for "database": missing oracleRegion/,
      );
    } finally {
      if (saved !== undefined) process.env.ORACLE_REGION = saved;
    }
  });

  test('a Provider error surfaces the status and the message', async () => {
    const adapter = new OracleCloudDatabaseAdapter({
      credentials: credentials(OCI_OK),
      fetch: async () =>
        json({ code: 'NotAuthorizedOrNotFound', message: 'Authorization failed' }, 404),
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /Oracle Cloud Autonomous Database list failed with 404 .*: Authorization failed/,
    );
  });

  test('create signs the POST body, polls the work request and returns the table id', async () => {
    const tableId = 'ocid1.nosqltable.oc1.iad.qa_one';
    const requests: RecordedRequest[] = [];
    let polls = 0;
    const adapter = new OracleCloudDatabaseAdapter({
      credentials: credentials(OCI_OK),
      date: DATE,
      poll: { sleep: async () => {} },
      fetch: async (input, init) => {
        const request = record(String(input), init);
        requests.push(request);
        if (request.method === 'POST') {
          return new Response(null, {
            status: 202,
            headers: { 'opc-work-request-id': 'wr-1' },
          });
        }
        polls += 1;
        return json(
          polls === 1
            ? { id: 'wr-1', status: 'IN_PROGRESS' }
            : {
                id: 'wr-1',
                status: 'SUCCEEDED',
                resources: [{ entityType: 'TABLE', actionType: 'CREATED', identifier: tableId }],
              },
        );
      },
    });

    expect(
      await adapter.provision({ action: 'create', kind: 'nosql-table', name: 'qa_one' }),
    ).toEqual({ kind: 'nosql-table', name: 'qa_one', action: 'create', resourceId: tableId });
    expect(polls).toBe(2);

    const post = requests[0]!;
    expect(post.method).toBe('POST');
    expect(post.url).toBe('https://nosql.us-ashburn-1.oci.oraclecloud.com/20190828/tables');
    expect(JSON.parse(post.body!)).toEqual({
      name: 'qa_one',
      compartmentId: 'ocid1.tenancy.oc1..example',
      ddlStatement: 'CREATE TABLE qa_one (id STRING, PRIMARY KEY(id))',
      tableLimits: {
        capacityMode: 'ON_DEMAND',
        maxReadUnits: 0,
        maxWriteUnits: 0,
        maxStorageInGBs: 25,
      },
    });
    expect(post.headers.get('x-content-sha256')).toBe(
      createHash('sha256').update(post.body!).digest('base64'),
    );
    expect(signatureVerifies(post)).toBe(true);
  });

  test('destroy signs a DELETE for the exact table, with no body digest', async () => {
    const requests: RecordedRequest[] = [];
    const adapter = new OracleCloudDatabaseAdapter({
      credentials: credentials(OCI_OK),
      date: DATE,
      poll: { sleep: async () => {} },
      fetch: async (input, init) => {
        const request = record(String(input), init);
        requests.push(request);
        if (request.method === 'DELETE') {
          return new Response(null, {
            status: 202,
            headers: { 'opc-work-request-id': 'wr-2' },
          });
        }
        return json({
          id: 'wr-2',
          status: 'SUCCEEDED',
          resources: [{ entityType: 'TABLE', actionType: 'DELETED', identifier: 'ocid1.tenancy' }],
        });
      },
    });

    expect(
      await adapter.provision({ action: 'destroy', kind: 'nosql-table', name: 'qa_one' }),
    ).toEqual({ kind: 'nosql-table', name: 'qa_one', action: 'destroy' });

    const deletion = requests[0]!;
    expect(deletion.method).toBe('DELETE');
    expect(deletion.url).toBe(
      'https://nosql.us-ashburn-1.oci.oraclecloud.com/20190828/tables/qa_one?compartmentId=ocid1.tenancy.oc1..example',
    );
    expect(deletion.headers.get('x-content-sha256')).toBeNull();
    expect(signatureVerifies(deletion)).toBe(true);
  });

  test('the compartment comes from ORACLE_COMPARTMENT_OCID while the keyId keeps the tenancy', async () => {
    const saved = process.env.ORACLE_COMPARTMENT_OCID;
    process.env.ORACLE_COMPARTMENT_OCID = 'ocid1.compartment.oc1..target';
    try {
      let post: RecordedRequest | undefined;
      const adapter = new OracleCloudDatabaseAdapter({
        credentials: credentials(OCI_OK),
        date: DATE,
        poll: { sleep: async () => {} },
        fetch: async (input, init) => {
          if (init?.method === 'POST') {
            post = record(String(input), init);
            return new Response(null, {
              status: 202,
              headers: { 'opc-work-request-id': 'wr-3' },
            });
          }
          return json({ id: 'wr-3', status: 'SUCCEEDED', resources: [] });
        },
      });

      await adapter.provision({ action: 'create', kind: 'nosql-table', name: 'qa_two' });

      expect(JSON.parse(post!.body!).compartmentId).toBe('ocid1.compartment.oc1..target');
      expect(post!.headers.get('authorization')).toContain('keyId="ocid1.tenancy.oc1..example/');
    } finally {
      if (saved === undefined) delete process.env.ORACLE_COMPARTMENT_OCID;
      else process.env.ORACLE_COMPARTMENT_OCID = saved;
    }
  });

  test('a failed work request surfaces its own error message', async () => {
    const adapter = new OracleCloudDatabaseAdapter({
      credentials: credentials(OCI_OK),
      date: DATE,
      poll: { sleep: async () => {} },
      fetch: async (input, init) => {
        const url = String(input);
        if (init?.method === 'POST') {
          return new Response(null, {
            status: 202,
            headers: { 'opc-work-request-id': 'wr-4' },
          });
        }
        if (url.endsWith('/workRequests/wr-4/errors')) {
          return json({
            items: [{ code: 'LimitExceeded', message: 'The table limit was exceeded.' }],
          });
        }
        return json({ id: 'wr-4', status: 'FAILED' });
      },
    });

    await expect(
      adapter.provision({ action: 'create', kind: 'nosql-table', name: 'qa_one' }),
    ).rejects.toThrow(/work request wr-4 failed: The table limit was exceeded\./);
  });

  test('an OCI create error surfaces its status and message', async () => {
    const adapter = new OracleCloudDatabaseAdapter({
      credentials: credentials(OCI_OK),
      date: DATE,
      fetch: async () =>
        json({ code: 'LimitExceeded', message: 'The table limit was exceeded.' }, 400),
    });

    await expect(
      adapter.provision({ action: 'create', kind: 'nosql-table', name: 'qa_one' }),
    ).rejects.toThrow(
      /Oracle Cloud NoSQL table create failed with 400[^:]*: The table limit was exceeded\./,
    );
  });

  test('a work request that never finishes times out instead of hanging', async () => {
    const adapter = new OracleCloudDatabaseAdapter({
      credentials: credentials(OCI_OK),
      date: DATE,
      poll: { timeoutMs: 1, intervalMs: 10, sleep: async () => {} },
      fetch: async (_input, init) => {
        if (init?.method === 'POST') {
          return new Response(null, {
            status: 202,
            headers: { 'opc-work-request-id': 'wr-5' },
          });
        }
        return json({ id: 'wr-5', status: 'IN_PROGRESS' });
      },
    });

    await expect(
      adapter.provision({ action: 'create', kind: 'nosql-table', name: 'qa_one' }),
    ).rejects.toThrow(/timed out after 1ms waiting for work request wr-5 \(IN_PROGRESS\)/);
  });

  test('an unsupported kind is refused by name before any request', async () => {
    let touched = false;
    const adapter = new OracleCloudDatabaseAdapter({
      credentials: credentials(OCI_OK),
      fetch: async () => {
        touched = true;
        return json({});
      },
    });

    await expect(
      adapter.provision({ action: 'create', kind: 'autonomous-database', name: 'qa-adb' }),
    ).rejects.toThrow('"autonomous-database" cannot be provisioned: only nosql-table is supported');
    expect(touched).toBe(false);
  });

  test('a missing provision credential is a clear error before any request', async () => {
    const adapter = new OracleCloudDatabaseAdapter({
      credentials: credentials({ oracleOcid: 'ocid1.tenancy.oc1..example' }),
      fetch: async () => {
        throw new Error('the API must not be touched');
      },
    });

    await expect(
      adapter.provision({ action: 'create', kind: 'nosql-table', name: 'qa_one' }),
    ).rejects.toThrow(/oracle-cloud is not configured for "database": missing oraclePrivateKey/);
  });

  test('a table name that could change the DDL is refused', async () => {
    const adapter = new OracleCloudDatabaseAdapter({
      credentials: credentials(OCI_OK),
      fetch: async () => {
        throw new Error('the API must not be touched');
      },
    });

    await expect(
      adapter.provision({ action: 'create', kind: 'nosql-table', name: 'qa one' }),
    ).rejects.toThrow(
      /the NoSQL table name "qa one" must start with a letter and hold only letters, digits and "_"/,
    );
  });
});
