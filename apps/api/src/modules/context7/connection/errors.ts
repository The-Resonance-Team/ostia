/** Why one Context7 call failed. 401/403 are rejections; 429 proves no dispatch. */
export type Context7FailureKind =
  'unauthorized' | 'forbidden' | 'rate-limited' | 'timeout' | 'malformed' | 'upstream' | 'network';

/** A classified Context7 failure. The message never contains the API key. */
export class Context7ApiError extends Error {
  readonly kind: Context7FailureKind;
  readonly status?: number;

  constructor(
    kind: Context7FailureKind,
    message: string,
    options: { status?: number; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'Context7ApiError';
    this.kind = kind;
    if (options.status !== undefined) this.status = options.status;
  }
}

/** Map an HTTP status to a Context7 failure kind. */
export function context7StatusKind(status: number): Context7FailureKind {
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 429) return 'rate-limited';
  return 'upstream';
}

/** An explicit 401/403: Context7 rejected the credential. */
export function isContext7PermissionRejection(error: unknown): boolean {
  return (
    error instanceof Context7ApiError &&
    (error.kind === 'unauthorized' || error.kind === 'forbidden')
  );
}

/** An unclear answer that must not be read as a permission rejection. */
export function isContext7AmbiguousFailure(error: unknown): boolean {
  return (
    error instanceof Context7ApiError &&
    (error.kind === 'timeout' ||
      error.kind === 'upstream' ||
      error.kind === 'network' ||
      error.kind === 'malformed')
  );
}

/** What a failed Context7 dispatch allows next (policy rule no-ambiguous-replay). */
export type Context7ReplayDecision = {
  readonly action: 'retry' | 'stop';
  readonly markLedgerExhausted: boolean;
  readonly reason: string;
};

/**
 * Decide whether one failed Context7 request may be replayed.
 *
 * A 429 did no work, so a retry cannot repeat an effect and the shared
 * teamspace ledger is exhausted. A timeout or 5xx may have run the request
 * already, so it ends the attempt for reconciliation.
 */
export function context7Replay(error: unknown): Context7ReplayDecision {
  if (error instanceof Context7ApiError) {
    switch (error.kind) {
      case 'rate-limited':
        return {
          action: 'retry',
          markLedgerExhausted: true,
          reason: 'Context7 rate-limited the request before producing a result.',
        };
      case 'unauthorized':
      case 'forbidden':
        return {
          action: 'stop',
          markLedgerExhausted: false,
          reason: 'Context7 rejected the credential; another attempt cannot succeed.',
        };
      case 'timeout':
      case 'upstream':
      case 'network':
      case 'malformed':
        return {
          action: 'stop',
          markLedgerExhausted: false,
          reason:
            'The dispatch outcome is unknown; record it for reconciliation instead of replaying.',
        };
    }
  }
  return {
    action: 'stop',
    markLedgerExhausted: false,
    reason: 'The failure is not a classified Context7 answer; do not replay it.',
  };
}

/** A request the Context7 connection layer can answer with a 400. */
export class Context7ConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'Context7ConnectionError';
  }
}
