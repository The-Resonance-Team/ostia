import type {
  FirecrawlOperationContract,
  FirecrawlSearchHit,
  FirecrawlSearchResult,
} from '@ostia/contracts';
import { isRecord } from '../../../record';
import {
  FirecrawlApiError,
  FirecrawlConnectionError,
  firecrawlStatusKind,
} from '../connection/errors';
import { firecrawlTransportError } from './credit-usage';

/** The balanced Firecrawl grant's one Provider/Service/operation. */
export const FIRECRAWL_SEARCH_CONTRACT: FirecrawlOperationContract = {
  operation: 'search-web',
  request: ['query', 'limit'],
  response: ['requestId', 'results'],
  queryMaxLength: 1_024,
  limit: { min: 1, max: 25, default: 5 },
};

export type FirecrawlSearchInput = { readonly query: string; readonly limit: number };

/** Validate one gateway search request against the operation contract. */
export function readFirecrawlSearch(input: unknown): FirecrawlSearchInput {
  if (!isRecord(input)) throw new FirecrawlConnectionError('Provide a JSON search request.');
  const { query, limit } = input;
  if (
    typeof query !== 'string' ||
    query.trim() === '' ||
    query.length > FIRECRAWL_SEARCH_CONTRACT.queryMaxLength
  )
    throw new FirecrawlConnectionError(
      `Provide a Firecrawl query up to ${FIRECRAWL_SEARCH_CONTRACT.queryMaxLength} characters.`,
    );
  const resolved = limit ?? FIRECRAWL_SEARCH_CONTRACT.limit.default;
  if (
    typeof resolved !== 'number' ||
    !Number.isInteger(resolved) ||
    resolved < FIRECRAWL_SEARCH_CONTRACT.limit.min ||
    resolved > FIRECRAWL_SEARCH_CONTRACT.limit.max
  )
    throw new FirecrawlConnectionError(
      `Firecrawl result limit must be between ${FIRECRAWL_SEARCH_CONTRACT.limit.min} and ${FIRECRAWL_SEARCH_CONTRACT.limit.max}.`,
    );
  return { query, limit: resolved };
}

/**
 * The credits one search may spend, reserved before dispatch.
 *
 * Firecrawl charges per scraped result; the request asks for web results
 * only, so two credits per possible result is the conservative hold. The
 * provider's own `creditsUsed` settles it afterwards.
 */
export function firecrawlQuotaCost(input: unknown): number {
  const parsed = readFirecrawlSearch(input);
  return 2 * parsed.limit;
}

type FirecrawlSearchAnswer = {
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

/** Normalize Firecrawl's web results; a result without a URL stays without one. */
export function firecrawlHits(answer: FirecrawlSearchAnswer): FirecrawlSearchHit[] {
  return (answer.data?.web ?? []).map((result) => ({
    ...(typeof result.url === 'string' ? { url: result.url } : {}),
    ...(typeof result.title === 'string' ? { title: result.title } : {}),
    ...(typeof result.description === 'string' ? { description: result.description } : {}),
  }));
}

/** One direct Firecrawl search; the credential is passed per call, never stored. */
export class FirecrawlSearch {
  private readonly fetchImpl: (input: string, init?: RequestInit) => Promise<Response>;
  private readonly timeoutMs: number;

  constructor(
    options: {
      readonly fetch?: (input: string, init?: RequestInit) => Promise<Response>;
      readonly timeoutMs?: number;
    } = {},
  ) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  /** The operation contract the gateway validates against. */
  get contract(): FirecrawlOperationContract {
    return FIRECRAWL_SEARCH_CONTRACT;
  }

  /** `POST /v2/search` with the validated query and limit. */
  async act(apiKey: string, account: string, request: unknown): Promise<FirecrawlSearchResult> {
    const { query, limit } = readFirecrawlSearch(request);
    let response: Response;
    try {
      response = await this.fetchImpl('https://api.firecrawl.dev/v2/search', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ query, limit }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw firecrawlTransportError(error);
    }
    if (!response.ok)
      throw new FirecrawlApiError(
        firecrawlStatusKind(response.status),
        `Firecrawl search failed with ${response.status}.`,
        { status: response.status },
      );
    const answer = (await response.json().catch(() => undefined)) as
      FirecrawlSearchAnswer | undefined;
    if (!answer || answer.success === false)
      throw new FirecrawlApiError(
        'upstream',
        `Firecrawl search failed: ${answer?.error || 'the answer was unreadable'}.`,
      );
    const results = firecrawlHits(answer);
    return {
      account,
      searchId: typeof answer.id === 'string' ? answer.id : null,
      creditsUsed:
        typeof answer.creditsUsed === 'number' && Number.isSafeInteger(answer.creditsUsed)
          ? answer.creditsUsed
          : null,
      results,
    };
  }
}
