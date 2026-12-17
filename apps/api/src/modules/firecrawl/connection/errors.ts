/** Why one Firecrawl call failed. 401/403 are rejections; 429 proves no dispatch. */
export type FirecrawlFailureKind =
  'unauthorized' | 'forbidden' | 'rate-limited' | 'timeout' | 'malformed' | 'upstream' | 'network';

/** A classified Firecrawl failure. The message never contains the API key. */
export class FirecrawlApiError extends Error {
  readonly kind: FirecrawlFailureKind;
  readonly status?: number;

  constructor(
    kind: FirecrawlFailureKind,
    message: string,
    options: { status?: number; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'FirecrawlApiError';
    this.kind = kind;
    if (options.status !== undefined) this.status = options.status;
  }
}

/** Map an HTTP status to a Firecrawl failure kind. */
export function firecrawlStatusKind(status: number): FirecrawlFailureKind {
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 429) return 'rate-limited';
  return 'upstream';
}

/** An explicit 401/403: Firecrawl rejected the credential. */
export function isFirecrawlPermissionRejection(error: unknown): boolean {
  return (
    error instanceof FirecrawlApiError &&
    (error.kind === 'unauthorized' || error.kind === 'forbidden')
  );
}

/**
 * An unclear answer that must not be read as a permission rejection.
 *
 * A timeout, a 5xx, a network fault or an unreadable body after a request may
 * hide an effect upstream, so the dispatch is ambiguous.
 */
export function isFirecrawlAmbiguousFailure(error: unknown): boolean {
  return (
    error instanceof FirecrawlApiError &&
    (error.kind === 'timeout' ||
      error.kind === 'upstream' ||
      error.kind === 'network' ||
      error.kind === 'malformed')
  );
}

/** What a failed Firecrawl dispatch allows next (policy rule no-ambiguous-replay). */
export type FirecrawlReplayDecision = {
  readonly action: 'retry' | 'stop';
  /** True when the whole pool must be marked exhausted, not only this account. */
  readonly markPoolExhausted: boolean;
  readonly reason: string;
};

/**
 * Decide whether one failed Firecrawl search may be replayed.
 *
 * Only a 429 is retryable: Firecrawl answered before doing any work, so a
 * retry cannot repeat an effect, and the shared pool is exhausted. A timeout
 * or 5xx may have run the search already, so it ends the attempt for
 * reconciliation instead of replaying it on another credential.
 */
export function firecrawlReplay(error: unknown): FirecrawlReplayDecision {
  if (error instanceof FirecrawlApiError) {
    switch (error.kind) {
      case 'rate-limited':
        return {
          action: 'retry',
          markPoolExhausted: true,
          reason: 'Firecrawl rate-limited the request before producing a result.',
        };
      case 'unauthorized':
      case 'forbidden':
        return {
          action: 'stop',
          markPoolExhausted: false,
          reason: 'Firecrawl rejected the credential; another attempt cannot succeed.',
        };
      case 'timeout':
      case 'upstream':
      case 'network':
      case 'malformed':
        return {
          action: 'stop',
          markPoolExhausted: false,
          reason:
            'The dispatch outcome is unknown; record it for reconciliation instead of replaying.',
        };
    }
  }
  return {
    action: 'stop',
    markPoolExhausted: false,
    reason: 'The failure is not a classified Firecrawl answer; do not replay it.',
  };
}

/** A request the Firecrawl connection layer can answer with a 400. */
export class FirecrawlConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FirecrawlConnectionError';
  }
}
