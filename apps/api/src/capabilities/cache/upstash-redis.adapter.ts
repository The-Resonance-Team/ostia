import { inventoryMetadata } from '../inventory-metadata';
import type { AccountName, CredentialAdapter } from '../../credentials/credentials';
import type {
  ActInput,
  ActResult,
  CapabilityAdapter,
  InventoryReport,
  InventoryResource,
} from '../../providers/capability-adapter';
import { requireCredentials } from '../credentials';
import type { FetchLike } from '../http';
import { listUpstashDatabases } from './upstash-client';
import { redisCommand } from './http';

export type UpstashRedisOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/**
 * Redis databases in one Upstash account (Capability `cache`).
 *
 * Credentials: `upstashEmail` and `upstashApiKey`.
 * Endpoint: `GET /redis/databases` against `https://api.upstash.com/v2` with
 * HTTP Basic auth (email:api key).
 * https://upstash.com/docs/devops/developer-api/redis/list_databases
 */
export class UpstashRedisCacheAdapter implements CapabilityAdapter {
  readonly provider = 'upstash' as const;
  readonly capability = 'cache' as const;

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: UpstashRedisOptions) {
    this.credentials = credentials;
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  async inventory(account?: AccountName): Promise<InventoryReport> {
    const { upstashEmail, upstashApiKey } = requireCredentials(
      this.credentials.get(this.capability, account),
      this.provider,
      this.capability,
      ['upstashEmail', 'upstashApiKey'],
    );

    const databases = await listUpstashDatabases(this.fetchImpl, upstashEmail, upstashApiKey);
    const resources: InventoryResource[] = databases.map((database) => ({
      id: database.database_id,
      kind: 'redis-database',
      name: database.database_name,
      ...inventoryMetadata({
        Region: database.region,
        Status: database.state,
        Type: database.type ?? database.database_type,
        Hostname: database.endpoint,
      }),
    }));

    // The list endpoint reports no usage, so the free allowance is unknown.
    return { resources, headroom: 'unknown' };
  }

  /**
   * Runs one string command on a database's REST endpoint:
   * `{ endpoint, action: 'set' | 'get' | 'delete', key, value? }` - `set`
   * needs a `value`.
   *
   * `endpoint` is the database's REST host, e.g. `us1-merry-cat-32748.upstash.io`
   * (a full `https://` URL is accepted too) and must be an Upstash one, since
   * it receives the Bearer token. Commands go in the path
   * (`/set/{key}/{value}`, `/get/{key}`, `/del/{key}`) with
   * `Authorization: Bearer <token>`; a set sends its value as the POST body.
   * The REST token is the API key - the email belongs to the Developer API,
   * which is the only Upstash API using Basic auth.
   * https://upstash.com/docs/redis/features/restapi
   */
  async act(input: ActInput, account?: AccountName): Promise<ActResult> {
    const { upstashApiKey } = requireCredentials(
      this.credentials.get(this.capability, account),
      this.provider,
      this.capability,
      ['upstashApiKey'],
    );
    const endpoint = typeof input.endpoint === 'string' ? input.endpoint : undefined;
    if (endpoint === undefined || endpoint === '') {
      throw new Error('cache act() needs an endpoint');
    }
    const key = typeof input.key === 'string' && input.key !== '' ? input.key : undefined;
    if (key === undefined) {
      throw new Error('cache act() needs a key');
    }
    const action = input.action;
    if (action !== 'set' && action !== 'get' && action !== 'delete') {
      throw new Error('cache act() needs an action of set, get or delete');
    }
    const value = typeof input.value === 'string' ? input.value : undefined;
    if (action === 'set' && value === undefined) {
      throw new Error('cache act() needs a value for a set');
    }

    // Accept both the bare host and a full https URL; redisCommand validates
    // the host before the token is sent.
    const host = endpoint.replace(/^https?:\/\//, '').replace(/\/+$/, '');
    const path =
      action === 'set'
        ? `set/${encodeURIComponent(key)}`
        : action === 'get'
          ? `get/${encodeURIComponent(key)}`
          : `del/${encodeURIComponent(key)}`;
    const answer = await redisCommand<string | number | null>(
      this.fetchImpl,
      host,
      upstashApiKey,
      action === 'set' ? 'SET' : action === 'get' ? 'GET' : 'DEL',
      path,
      action === 'set' ? value : undefined,
    );
    return {
      delivery: `${host}/${key}`,
      detail: { endpoint: host, key, action, result: answer.result ?? null },
    };
  }
}
