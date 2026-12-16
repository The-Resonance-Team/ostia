import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import type { CredentialAdapter, Credentials } from '../../credentials/credentials';
import { AtlasDatabaseAdapter } from './mongodb-atlas.adapter';

function credentials(values: Credentials): Pick<CredentialAdapter, 'get'> {
  return { get: () => values };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const ATLAS_OK = {
  mongodbAtlasPublicKey: 'abcdefgh',
  mongodbAtlasPrivateKey: '1234-5678-90ab-cdef',
};

const REALM = 'MMS Public API';
const NONCE = 'dcdd0fdcfb0d4a2b';

const md5 = (value: string) => createHash('md5').update(value).digest('hex');

/** The header value a Digest server expects for one request (RFC 7616, qop=auth). */
function expectedDigest(authorization: string, method: string, uri: string): string {
  const params = Object.fromEntries(
    [...authorization.replace(/^Digest\s+/u, '').matchAll(/([a-z]+)=(?:"([^"]*)"|([^,]+))/gu)].map(
      (match) => [match[1], match[2] ?? match[3]],
    ),
  );
  const ha1 = md5(`${ATLAS_OK.mongodbAtlasPublicKey}:${REALM}:${ATLAS_OK.mongodbAtlasPrivateKey}`);
  const ha2 = md5(`${method}:${uri}`);
  return md5(`${ha1}:${NONCE}:${params.nc}:${params.cnonce}:${params.qop}:${ha2}`);
}

/** A fake Atlas server: challenges once with Digest, then checks the answer. */
function atlasFetch(routes: (url: URL) => unknown) {
  const requests: { url: string; authorization: string | null; accept: string | null }[] = [];
  const fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(input);
    const headers = new Headers(init?.headers);
    const authorization = headers.get('authorization');
    requests.push({ url: input, authorization, accept: headers.get('accept') });

    if (authorization === null) {
      return new Response(
        JSON.stringify({
          error: 401,
          errorCode: 'UNAUTHORIZED',
          detail: 'You are not authorized for this resource.',
          reason: 'Unauthorized',
        }),
        {
          status: 401,
          headers: {
            'content-type': 'application/json',
            'www-authenticate': `Digest realm="${REALM}", nonce="${NONCE}", qop="auth", algorithm=MD5, stale=false`,
          },
        },
      );
    }

    const uri = `${url.pathname}${url.search}`;
    const response = expectedDigest(authorization, 'GET', uri);
    if (!authorization.includes(`response="${response}"`)) {
      return json({ error: 401, errorCode: 'INVALID_AUTH', detail: 'bad digest' }, 401);
    }
    return json(routes(url));
  };
  return { fetch, requests };
}

describe('AtlasDatabaseAdapter', () => {
  test('answers the Digest challenge and lists clusters of every project', async () => {
    const atlas = atlasFetch((url) => {
      if (url.pathname.endsWith('/groups')) {
        return {
          results: [
            { id: '5e2211c17a3e5a48f5497de3', name: 'app', orgId: '5e2211c17a3e5a48f5497de4' },
          ],
          totalCount: 1,
        };
      }
      return {
        results: [
          {
            id: '32b6e34b3d91647abb20e7b8',
            name: 'Cluster0',
            clusterType: 'REPLICASET',
            stateName: 'IDLE',
            paused: false,
            groupId: '5e2211c17a3e5a48f5497de3',
          },
          {
            id: '43c7f45c4e02758bcc31f8c9',
            name: 'Cluster1',
            clusterType: 'SHARDED',
            stateName: 'IDLE',
            paused: true,
          },
        ],
        totalCount: 2,
      };
    });
    const adapter = new AtlasDatabaseAdapter({
      credentials: credentials(ATLAS_OK),
      fetch: atlas.fetch,
    });

    expect(await adapter.inventory()).toMatchObject({
      resources: [
        { id: '32b6e34b3d91647abb20e7b8', kind: 'atlas-cluster', name: 'Cluster0' },
        { id: '43c7f45c4e02758bcc31f8c9', kind: 'atlas-cluster', name: 'Cluster1' },
      ],
      headroom: 'unknown',
    });
    expect(atlas.requests.map(({ url }) => url)).toEqual([
      'https://cloud.mongodb.com/api/atlas/v2/groups?pageNum=1&itemsPerPage=500',
      'https://cloud.mongodb.com/api/atlas/v2/groups?pageNum=1&itemsPerPage=500',
      'https://cloud.mongodb.com/api/atlas/v2/groups/5e2211c17a3e5a48f5497de3/clusters?pageNum=1&itemsPerPage=500',
      'https://cloud.mongodb.com/api/atlas/v2/groups/5e2211c17a3e5a48f5497de3/clusters?pageNum=1&itemsPerPage=500',
    ]);
    expect(atlas.requests[1]?.authorization?.startsWith('Digest ')).toBe(true);
    expect(atlas.requests[1]?.accept).toBe('application/vnd.atlas.2023-01-01+json');
    expect(atlas.requests[3]?.accept).toBe('application/vnd.atlas.2024-08-05+json');
    expect(adapter.provider).toBe('mongodb-atlas');
    expect(adapter.capability).toBe('database');
  });

  test('a missing credential is a clear not-configured error, not an empty success', async () => {
    const adapter = new AtlasDatabaseAdapter({
      credentials: credentials({ mongodbAtlasPublicKey: 'abcdefgh' }),
      fetch: async () => {
        throw new Error('the network must not be touched');
      },
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /mongodb-atlas is not configured for "database": missing mongodbAtlasPrivateKey/,
    );
  });

  test('a Provider error surfaces the status and the message', async () => {
    const adapter = new AtlasDatabaseAdapter({
      credentials: credentials(ATLAS_OK),
      fetch: async () =>
        json(
          {
            error: 403,
            errorCode: 'FORBIDDEN',
            detail: 'Your API key is not authorized for this project.',
            reason: 'Forbidden',
          },
          403,
        ),
    });

    await expect(adapter.inventory()).rejects.toThrow(
      /MongoDB Atlas list failed with 403 .*: Your API key is not authorized for this project\./,
    );
  });
});
