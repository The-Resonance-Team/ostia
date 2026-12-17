import type {
  Context7DocumentationResult,
  Context7OperationContract,
  Context7Snippet,
} from '@ostia/contracts';
import { isRecord } from '../../../record';
import {
  Context7ApiError,
  Context7ConnectionError,
  context7StatusKind,
} from '../connection/errors';

export const CONTEXT7_API_BASE = 'https://context7.com/api';

/** The balanced Context7 grant's one Provider/Service/operation. */
export const CONTEXT7_DOCUMENTATION_CONTRACT: Context7OperationContract = {
  operation: 'search-documentation',
  request: ['query', 'limit'],
  response: ['requestId', 'results'],
  queryMaxLength: 4_096,
  limit: { min: 1, max: 25, default: 5 },
};

export type Context7DocumentationInput = { readonly query: string; readonly limit: number };

/** Validate one documentation request against the operation contract. */
export function readContext7Documentation(input: unknown): Context7DocumentationInput {
  if (!isRecord(input)) throw new Context7ConnectionError('Provide a JSON documentation request.');
  const { query, limit } = input;
  if (
    typeof query !== 'string' ||
    query.trim() === '' ||
    query.length > CONTEXT7_DOCUMENTATION_CONTRACT.queryMaxLength
  )
    throw new Context7ConnectionError(
      `Provide a Context7 question up to ${CONTEXT7_DOCUMENTATION_CONTRACT.queryMaxLength} characters.`,
    );
  const resolved = limit ?? CONTEXT7_DOCUMENTATION_CONTRACT.limit.default;
  if (
    typeof resolved !== 'number' ||
    !Number.isInteger(resolved) ||
    resolved < CONTEXT7_DOCUMENTATION_CONTRACT.limit.min ||
    resolved > CONTEXT7_DOCUMENTATION_CONTRACT.limit.max
  )
    throw new Context7ConnectionError(
      `Context7 result limit must be between ${CONTEXT7_DOCUMENTATION_CONTRACT.limit.min} and ${CONTEXT7_DOCUMENTATION_CONTRACT.limit.max}.`,
    );
  return { query, limit: resolved };
}

function fields(entry: Record<string, unknown>): Omit<Context7Snippet, never> {
  const code = Array.isArray(entry.codeList)
    ? entry.codeList
        .flatMap((item: unknown) =>
          isRecord(item) && typeof item.code === 'string' ? [item.code] : [],
        )
        .join('\n')
    : undefined;
  const url = entry.sourceUrl ?? entry.url ?? entry.codeId ?? entry.pageId;
  const title = entry.title ?? entry.pageTitle ?? entry.codeTitle;
  const description = entry.description ?? entry.codeDescription;
  const content = entry.content ?? (code || undefined);
  return {
    ...(typeof title === 'string' ? { title } : {}),
    ...(typeof description === 'string' ? { description } : {}),
    ...(typeof content === 'string' ? { content } : {}),
    ...(typeof url === 'string' ? { url } : {}),
  };
}

/**
 * Normalize Context7's documentation answer into the shared snippet shape.
 *
 * Info and code snippets are merged and ranked by Context7's own rank; a
 * plain string snippet stays content, and an entry with nothing displayable
 * is dropped instead of becoming an empty result.
 */
export function mapContext7Snippets(detail: unknown): Context7Snippet[] {
  if (!isRecord(detail)) return [];
  const snippets: unknown[] = [
    ...(Array.isArray(detail.infoSnippets) ? detail.infoSnippets : []),
    ...(Array.isArray(detail.codeSnippets) ? detail.codeSnippets : []),
  ];
  const rank = (entry: unknown) =>
    isRecord(entry) && typeof entry.rank === 'number' ? entry.rank : Number.MAX_SAFE_INTEGER;
  return snippets
    .sort((a, b) => rank(a) - rank(b))
    .flatMap((entry): Context7Snippet[] => {
      if (typeof entry === 'string') return [{ content: entry }];
      if (!isRecord(entry)) return [];
      const mapped = fields(entry);
      return Object.keys(mapped).length ? [mapped] : [];
    });
}

/** One direct Context7 documentation search; the credential is passed per call. */
export class Context7Documentation {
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
  get contract(): Context7OperationContract {
    return CONTEXT7_DOCUMENTATION_CONTRACT;
  }

  /**
   * `GET /v3/search` with the validated query.
   *
   * A 404 `no_documentation_found` is an empty answer, not a failure; any
   * other 404 is. Redirects are refused and the call has a hard timeout.
   */
  async search(
    apiKey: string,
    account: string,
    request: unknown,
  ): Promise<Context7DocumentationResult> {
    const { query, limit } = readContext7Documentation(request);
    const params = new URLSearchParams({ query, type: 'json' });
    let response: Response;
    try {
      response = await this.fetchImpl(`${CONTEXT7_API_BASE}/v3/search?${params}`, {
        headers: { authorization: `Bearer ${apiKey}` },
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw context7TransportError(error);
    }
    if (response.status === 404) {
      const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
      if (body?.error === 'no_documentation_found') return { account, empty: true, results: [] };
      throw new Context7ApiError('upstream', 'Context7 documentation search was unavailable.', {
        status: 404,
      });
    }
    if (!response.ok)
      throw new Context7ApiError(
        context7StatusKind(response.status),
        `Context7 documentation search failed with ${response.status}.`,
        { status: response.status },
      );
    const detail = (await response.json().catch(() => undefined)) as unknown;
    if (detail === undefined)
      throw new Context7ApiError('malformed', 'Context7 returned an unreadable answer.');
    const results = mapContext7Snippets(detail).slice(0, limit);
    return { account, empty: results.length === 0, results };
  }
}

/** Classify a thrown fetch: a timeout is its own kind, anything else is network. */
export function context7TransportError(error: unknown): Context7ApiError {
  const name = error instanceof Error ? error.name : '';
  const kind = name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network';
  return new Context7ApiError(
    kind,
    kind === 'timeout' ? 'Context7 timed out.' : 'Context7 could not be reached.',
    { cause: error },
  );
}
