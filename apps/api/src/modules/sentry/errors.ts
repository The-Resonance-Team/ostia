/** Why one Sentry call failed. 401/403 are rejections; the rest are ambiguous. */
export type SentryFailureKind =
  'unauthorized' | 'forbidden' | 'rate-limited' | 'timeout' | 'malformed' | 'upstream' | 'network';

/** A classified Sentry failure. The message never contains the token. */
export class SentryApiError extends Error {
  readonly kind: SentryFailureKind;
  readonly status?: number;

  constructor(
    kind: SentryFailureKind,
    message: string,
    options: { status?: number; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'SentryApiError';
    this.kind = kind;
    if (options.status !== undefined) this.status = options.status;
  }
}

/** An explicit 401/403: Sentry rejected the token or its permissions. */
export function isSentryPermissionRejection(error: unknown): boolean {
  return (
    error instanceof SentryApiError && (error.kind === 'unauthorized' || error.kind === 'forbidden')
  );
}

/** An unclear answer that must not be read as a permission rejection. */
export function isSentryAmbiguousFailure(error: unknown): boolean {
  return (
    error instanceof SentryApiError && error.kind !== 'unauthorized' && error.kind !== 'forbidden'
  );
}

/** The message of any failure, without inventing a classification. */
export function sentryFailureMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** A request the Sentry connection layer can answer with a 400. */
export class SentryConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SentryConnectionError';
  }
}
