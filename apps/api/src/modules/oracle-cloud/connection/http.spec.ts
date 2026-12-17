import { describe, expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import {
  isOracleCloudAmbiguousFailure,
  isOracleCloudPermissionRejection,
  OracleCloudApiError,
} from './errors';
import {
  listOraclePages,
  oracleCloudJson,
  oracleCloudRequest,
  type OracleCloudFetch,
} from './http';

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const credentials = {
  oracleOcid: 'ocid1.tenancy.oc1..fixture',
  oracleUserOcid: 'ocid1.user.oc1..fixture',
  oracleFingerprint: `${'aa:'.repeat(15)}aa`,
  oraclePrivateKey: privateKey,
  oracleRegion: 'ap-singapore-1',
};

const url = new URL('https://iaas.ap-singapore-1.oraclecloud.com/20160918/instances');

function answering(
  status: number,
  body: unknown = {},
  headers: Record<string, string> = {},
): OracleCloudFetch {
  return async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', ...headers },
    });
}

async function failure(
  fetchImpl: OracleCloudFetch,
  timeoutMs = 1_000,
): Promise<OracleCloudApiError> {
  try {
    await oracleCloudRequest({
      fetchImpl,
      credentials,
      operation: 'Oracle Cloud instance list',
      service: 'compute',
      url,
      timeoutMs,
    });
  } catch (error) {
    return error as OracleCloudApiError;
  }
  throw new Error('the request should have failed');
}

async function jsonFailure(fetchImpl: OracleCloudFetch): Promise<OracleCloudApiError> {
  try {
    await oracleCloudJson({
      fetchImpl,
      credentials,
      operation: 'Oracle Cloud instance list',
      service: 'compute',
      url,
    });
  } catch (error) {
    return error as OracleCloudApiError;
  }
  throw new Error('the request should have failed');
}

describe('Oracle Cloud HTTP classification', () => {
  test('401 and 403 are explicit permission rejections', async () => {
    for (const status of [401, 403]) {
      const error = await failure(answering(status, { code: 'NotAuthenticated' }));
      expect(error.kind).toBe(status === 401 ? 'unauthorized' : 'forbidden');
      expect(error.status).toBe(status);
      expect(isOracleCloudPermissionRejection(error)).toBe(true);
      expect(isOracleCloudAmbiguousFailure(error)).toBe(false);
    }
  });

  test('429 is a rate limit, never a permission rejection', async () => {
    const error = await failure(answering(429, { code: 'TooManyRequests' }));
    expect(error.kind).toBe('rate-limited');
    expect(error.status).toBe(429);
    expect(isOracleCloudAmbiguousFailure(error)).toBe(true);
    expect(isOracleCloudPermissionRejection(error)).toBe(false);
  });

  test('5xx is an ambiguous upstream failure', async () => {
    const error = await failure(answering(503));
    expect(error.kind).toBe('upstream');
    expect(error.status).toBe(503);
    expect(isOracleCloudAmbiguousFailure(error)).toBe(true);
  });

  test('an unreadable body is malformed, not a permission rejection', async () => {
    const error = await jsonFailure(async () => new Response('not json', { status: 200 }));
    expect(error.kind).toBe('malformed');
    expect(isOracleCloudAmbiguousFailure(error)).toBe(true);
    expect(isOracleCloudPermissionRejection(error)).toBe(false);
  });

  test('a timeout is classified from the abort, not from the error name', async () => {
    const hanging: OracleCloudFetch = (_input, init) => {
      const signal = init?.signal;
      return new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason));
      });
    };
    const error = await failure(hanging, 10);
    expect(error.kind).toBe('timeout');
    expect(isOracleCloudAmbiguousFailure(error)).toBe(true);
  });

  test('a network failure is ambiguous', async () => {
    const error = await failure(async () => {
      throw new Error('connection refused');
    });
    expect(error.kind).toBe('network');
    expect(isOracleCloudAmbiguousFailure(error)).toBe(true);
  });
});

describe('OCI pagination', () => {
  test('follows opc-next-page until the last page', async () => {
    const pages: string[] = [];
    const fetchImpl: OracleCloudFetch = async (input) => {
      const target = new URL(input);
      const page = target.searchParams.get('page');
      pages.push(page ?? 'first');
      if (page === null)
        return new Response(JSON.stringify([{ id: 'one' }]), {
          headers: { 'opc-next-page': 'second' },
        });
      return new Response(JSON.stringify({ items: [{ id: 'two' }] }));
    };
    const { items, pages: count } = await listOraclePages<{ id: string }>({
      fetchImpl,
      credentials,
      operation: 'Oracle Cloud instance list',
      service: 'compute',
      url: url.toString(),
      query: { compartmentId: 'ocid1.tenancy.oc1..fixture' },
      limit: { param: 'limit', value: 100 },
    });
    expect(items.map(({ id }) => id)).toEqual(['one', 'two']);
    expect(count).toBe(2);
    expect(pages).toEqual(['first', 'second']);
  });

  test('a repeated page token ends the loop instead of looping forever', async () => {
    const fetchImpl: OracleCloudFetch = async () =>
      new Response(JSON.stringify([{ id: 'same' }]), { headers: { 'opc-next-page': 'again' } });
    const { items, pages } = await listOraclePages<{ id: string }>({
      fetchImpl,
      credentials,
      operation: 'Oracle Cloud instance list',
      service: 'compute',
      url: url.toString(),
    });
    expect(items).toHaveLength(2);
    expect(pages).toBe(2);
  });
});
