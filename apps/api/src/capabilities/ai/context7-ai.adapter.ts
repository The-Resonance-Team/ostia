import { inventoryMetadata } from '../inventory-metadata';
import type { AccountName, CredentialAdapter } from '../../credentials/credentials';
import type {
  ActInput,
  CapabilityAdapter,
  InventoryReport,
  InventoryResource,
} from '../../providers/capability-adapter';
import { requireCredentials } from '../credentials';
import { headroomPercent, jsonResult, type FetchLike } from '../http';
import { context7Allowance, type Context7Usage } from './context7-usage';

/** The Context7 API root (Bearer API key). */
export const CONTEXT7_API_BASE = 'https://context7.com/api';

/** `GET /v2/teamspaces`: the teamspaces the key can read. */
type Context7Teamspaces = {
  readonly teamspaces?: readonly {
    readonly id: string;
    readonly name?: string;
    readonly role?: string;
    readonly ownerPlan?: string | null;
  }[];
};

export type Context7AiOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/**
 * Context7 teamspaces and the documentation member is one resource
 * (Capability `ai`).
 *
 * Credentials: `context7ApiKey`.
 * Endpoints against `https://context7.com/api`, all with
 * `Authorization: Bearer <api key>`:
 * - `GET /v2/teamspaces` - the teamspaces the key is a member of;
 * - `GET /v2/usage` - the member's monthly requests and the plan's included
 *   requests, for headroom (a failed usage call only makes headroom unknown;
 *   the teamspace list already answered).
 * https://context7.com/openapi.json
 */
export class Context7AiAdapter implements CapabilityAdapter {
  readonly provider = 'context7' as const;
  readonly capability = 'ai' as const;

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: Context7AiOptions) {
    this.credentials = credentials;
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  async inventory(account?: AccountName): Promise<InventoryReport> {
    const { context7ApiKey } = requireCredentials(
      this.credentials.get(this.capability, account),
      this.provider,
      this.capability,
      ['context7ApiKey'],
    );
    const headers = { authorization: `Bearer ${context7ApiKey}` };

    const teamspacesResponse = await this.fetchImpl(`${CONTEXT7_API_BASE}/v2/teamspaces`, {
      headers,
      signal: AbortSignal.timeout(8_000),
    });
    const teamspaces = await jsonResult<Context7Teamspaces>(
      teamspacesResponse,
      'Context7 teamspace list',
    );
    const resources: InventoryResource[] = (teamspaces.teamspaces ?? []).map((teamspace) => ({
      id: teamspace.id,
      kind: 'context7-account',
      name: teamspace.name ?? teamspace.id,
      ...inventoryMetadata({ Role: teamspace.role, 'Owner plan': teamspace.ownerPlan }),
    }));

    return {
      resources,
      headroom: await this.usageHeadroom(headers).catch(() => 'unknown' as const),
    };
  }

  async act(input: ActInput, account?: AccountName) {
    const { context7ApiKey } = requireCredentials(
      this.credentials.get(this.capability, account),
      this.provider,
      this.capability,
      ['context7ApiKey'],
    );
    if (typeof input.query !== 'string' || !input.query.trim() || input.query.length > 4_096)
      throw new Error('Provide a Context7 question up to 4096 characters');
    const query = new URLSearchParams({ query: input.query, type: 'json' });
    const response = await this.fetchImpl(`${CONTEXT7_API_BASE}/v3/search?${query}`, {
      headers: { authorization: `Bearer ${context7ApiKey}` },
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 404) {
      const body = await response.json().catch(() => null);
      if ((body as { error?: string } | null)?.error === 'no_documentation_found')
        return { detail: { codeSnippets: [], infoSnippets: [] } };
      throw new Error('Context7 documentation search was unavailable');
    }
    return {
      detail: await jsonResult<Record<string, unknown>>(response, 'Context7 documentation search'),
    };
  }

  /** The percentage of this month's included requests left, or 'unknown'. */
  private async usageHeadroom(
    headers: Readonly<Record<string, string>>,
  ): Promise<number | 'unknown'> {
    const response = await this.fetchImpl(`${CONTEXT7_API_BASE}/v2/usage`, {
      headers,
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) return 'unknown';
    const usage = (await response.json().catch(() => undefined)) as Context7Usage | undefined;
    const allowance = context7Allowance(usage);
    if (!allowance) return 'unknown';
    return headroomPercent(allowance.used, allowance.limit);
  }
}
