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
import { headroomPercent, jsonResult, type FetchLike } from '../http';
import { firecrawlAllowance, type FirecrawlCreditUsage } from './firecrawl-usage';

/** The Firecrawl API root (Bearer API key). */
export const FIRECRAWL_API_BASE = 'https://api.firecrawl.dev/v2';

/**
 * `GET /team/credit-usage`: the authenticated team's credits.
 * https://docs.firecrawl.dev/api-reference/endpoint/credit-usage
 */
type FirecrawlCreditResponse = {
  readonly success?: boolean;
  readonly data?: FirecrawlCreditUsage;
  readonly error?: string;
};

/** `POST /search`: one web result plus the job's id and credit cost. */
type FirecrawlSearch = {
  readonly success?: boolean;
  readonly data?: {
    readonly web?: readonly {
      readonly url?: string;
      readonly title?: string;
      readonly description?: string;
    }[];
  };
  readonly id?: string;
  readonly creditsUsed?: number;
  readonly warning?: string | null;
  readonly error?: string;
};

export type FirecrawlSearchOptions = {
  /** Yields the Credential fields; throws when a Capability is unconfigured. */
  readonly credentials: Pick<CredentialAdapter, 'get'>;
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: FetchLike;
};

/**
 * The Firecrawl team account (Capability `search`).
 *
 * Credentials: `firecrawlApiKey`.
 * Endpoint: `GET /team/credit-usage` against `https://api.firecrawl.dev/v2`
 * with a Bearer token - the account itself is the one resource Firecrawl
 * exposes at this level, and its credits are the free-allowance headroom.
 */
export class FirecrawlSearchAdapter implements CapabilityAdapter {
  readonly provider = 'firecrawl' as const;
  readonly capability = 'search' as const;

  private readonly credentials: Pick<CredentialAdapter, 'get'>;
  private readonly fetchImpl: FetchLike;

  constructor({ credentials, fetch: fetchImpl }: FirecrawlSearchOptions) {
    this.credentials = credentials;
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  async inventory(account?: AccountName): Promise<InventoryReport> {
    const { firecrawlApiKey } = requireCredentials(
      this.credentials.get(this.capability, account),
      this.provider,
      this.capability,
      ['firecrawlApiKey'],
    );

    const response = await this.fetchImpl(`${FIRECRAWL_API_BASE}/team/credit-usage`, {
      headers: { authorization: `Bearer ${firecrawlApiKey}` },
    });
    const body = await jsonResult<FirecrawlCreditResponse>(response, 'Firecrawl credit usage');
    const usage = body.data;
    if (body.success === false || usage === undefined) {
      throw new Error(
        `Firecrawl credit usage failed: ${body.error || 'no credit usage information'}`,
      );
    }

    const { remainingCredits, planCredits } = usage;
    const allowance = firecrawlAllowance(usage);
    const headroom = allowance
      ? headroomPercent(allowance.used, allowance.limit)
      : ('unknown' as const);
    const resources: InventoryResource[] = [
      {
        id: 'team',
        kind: 'firecrawl-account',
        name: 'Firecrawl team',
        ...inventoryMetadata({
          'Plan credits': planCredits,
          'Remaining credits': remainingCredits,
          'Billing period start': usage.billingPeriodStart,
          'Billing period end': usage.billingPeriodEnd,
        }),
      },
    ];

    return { resources, headroom };
  }

  /**
   * Runs one web search: `POST /search` with `{ query, limit }`.
   * https://docs.firecrawl.dev/api-reference/endpoint/search
   *
   * The detail holds the search id, the credit cost and the result ids (the
   * result URLs); the delivery is the search id.
   */
  quotaCost(input: ActInput) {
    const limit = input.limit === undefined ? 10 : Number(input.limit);
    // The request sends one web source with no scraping. Reserve two credits per possible result.
    return { credits: Number.isInteger(limit) && limit >= 1 && limit <= 100 ? 2 * limit : 0 };
  }

  async act(input: ActInput, account?: AccountName): Promise<ActResult> {
    const { firecrawlApiKey } = requireCredentials(
      this.credentials.get(this.capability, account),
      this.provider,
      this.capability,
      ['firecrawlApiKey'],
    );
    const query = input.query;
    if (typeof query !== 'string' || query.trim() === '') {
      throw new Error('search act() needs a non-empty query');
    }
    const limit = typeof input.limit === 'number' ? input.limit : undefined;
    if (
      input.limit !== undefined &&
      (limit === undefined || !Number.isInteger(limit) || limit < 1 || limit > 100)
    )
      throw new Error('Firecrawl result limit must be between 1 and 100');

    const response = await this.fetchImpl(`${FIRECRAWL_API_BASE}/search`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${firecrawlApiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ query, ...(limit === undefined ? {} : { limit }) }),
    });
    const body = await jsonResult<FirecrawlSearch>(response, 'Firecrawl search');
    if (body.success === false) {
      throw new Error(`Firecrawl search failed: ${body.error || 'no error message'}`);
    }

    const results = body.data?.web ?? [];
    const ids = results.flatMap((result) => (result.url === undefined ? [] : [result.url]));
    return {
      ...(body.id === undefined ? {} : { delivery: body.id }),
      detail: {
        count: results.length,
        ids,
        results,
        creditsUsed: body.creditsUsed ?? null,
      },
    };
  }
}
