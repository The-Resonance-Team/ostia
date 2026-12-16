import { inventoryMetadata } from '../inventory-metadata';
import type { AccountName, CredentialAdapter } from '../../credentials/credentials';
import type {
  CapabilityAdapter,
  InventoryReport,
  InventoryResource,
} from '../../providers/capability-adapter';
import { requireCredentials } from '../credentials';
import { jsonResult, type FetchLike } from '../http';
import { basicAuth } from './http';
import { UPSTASH_API_BASE } from '../cache/upstash-client';

/**
 * The QStash users endpoint on the Upstash Developer API.
 *
 * Documented at https://upstash.com/docs/api-reference/qstash/list-qstash-users:
 * `GET /qstash/users` returns every QStash user of the account. Kept as one
 * constant because the QStash surface is the least stable part of the API.
 */
export const UPSTASH_QSTASH_ENDPOINT = `${UPSTASH_API_BASE}/qstash/users`;

/** One QStash user as the list endpoint returns it (non-secret fields only). */
type QStashUser = {
  readonly id: string;
  readonly customer_id?: string;
  readonly state?: string;
  readonly active?: boolean;
  readonly type?: string;
  readonly region?: string;
};

export type UpstashQstashOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/**
 * QStash users in one Upstash account (Capability `queue`).
 *
 * Credentials: `upstashEmail` and `upstashApiKey`.
 * Endpoint: `GET /qstash/users` against `https://api.upstash.com/v2` with
 * HTTP Basic auth (email:api key). The Developer API exposes QStash users, not
 * individual queues, so one user is one queue resource.
 */
export class UpstashQstashQueueAdapter implements CapabilityAdapter {
  readonly provider = 'upstash' as const;
  readonly capability = 'queue' as const;

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: UpstashQstashOptions) {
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

    const response = await this.fetchImpl(UPSTASH_QSTASH_ENDPOINT, {
      headers: { authorization: basicAuth(upstashEmail, upstashApiKey) },
    });
    const users = await jsonResult<readonly QStashUser[]>(response, 'Upstash QStash user list');
    const resources: InventoryResource[] = users.map((user) => ({
      id: user.id,
      kind: 'qstash-user',
      name: user.customer_id ?? user.id,
      ...inventoryMetadata({
        Status: user.state,
        Active: user.active,
        Type: user.type,
        Region: user.region,
      }),
    }));

    // The list endpoint reports no usage, so the free allowance is unknown.
    return { resources, headroom: 'unknown' };
  }
}
