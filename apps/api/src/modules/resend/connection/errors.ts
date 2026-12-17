/** Why one Resend call failed. 401/403 are rejections; 429 proves no dispatch. */
export type ResendFailureKind =
  'unauthorized' | 'forbidden' | 'rate-limited' | 'timeout' | 'malformed' | 'upstream' | 'network';

/** A classified Resend failure. The message never contains the API key. */
export class ResendApiError extends Error {
  readonly kind: ResendFailureKind;
  readonly status?: number;

  constructor(
    kind: ResendFailureKind,
    message: string,
    options: { status?: number; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ResendApiError';
    this.kind = kind;
    if (options.status !== undefined) this.status = options.status;
  }
}

/** Map an HTTP status to a Resend failure kind. */
export function resendStatusKind(status: number): ResendFailureKind {
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 429) return 'rate-limited';
  return 'upstream';
}

/** An explicit 401/403: Resend rejected the key or the envelope. */
export function isResendPermissionRejection(error: unknown): boolean {
  return (
    error instanceof ResendApiError && (error.kind === 'unauthorized' || error.kind === 'forbidden')
  );
}

/** An unclear answer that must not be read as a permission rejection. */
export function isResendAmbiguousFailure(error: unknown): boolean {
  return (
    error instanceof ResendApiError &&
    (error.kind === 'timeout' ||
      error.kind === 'upstream' ||
      error.kind === 'network' ||
      error.kind === 'malformed')
  );
}

/** What a failed Resend dispatch allows next (policy rule no-ambiguous-replay). */
export type ResendReplayDecision = {
  readonly action: 'retry' | 'stop';
  readonly markPoolExhausted: boolean;
  readonly reason: string;
};

/**
 * Decide whether one failed Resend send may be replayed.
 *
 * Only a 429 is retryable: Resend answered before accepting the email, so a
 * retry cannot send it twice, and the daily/monthly pool is exhausted. A
 * timeout or 5xx may have accepted the email, so it ends the attempt for
 * reconciliation.
 */
export function resendReplay(error: unknown): ResendReplayDecision {
  if (error instanceof ResendApiError) {
    switch (error.kind) {
      case 'rate-limited':
        return {
          action: 'retry',
          markPoolExhausted: true,
          reason: 'Resend rate-limited the request before accepting the email.',
        };
      case 'unauthorized':
      case 'forbidden':
        return {
          action: 'stop',
          markPoolExhausted: false,
          reason: 'Resend rejected the credential or the envelope; another attempt cannot succeed.',
        };
      case 'timeout':
      case 'upstream':
      case 'network':
      case 'malformed':
        return {
          action: 'stop',
          markPoolExhausted: false,
          reason: 'The send outcome is unknown; record it for reconciliation instead of replaying.',
        };
    }
  }
  return {
    action: 'stop',
    markPoolExhausted: false,
    reason: 'The failure is not a classified Resend answer; do not replay it.',
  };
}

/** A request the Resend connection layer can answer with a 400. */
export class ResendConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ResendConnectionError';
  }
}
