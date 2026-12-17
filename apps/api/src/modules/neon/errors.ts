/** Why one Neon call failed. 401/403 are rejections; the rest are ambiguous. */
export type NeonFailureKind =
  'unauthorized' | 'forbidden' | 'rate-limited' | 'timeout' | 'malformed' | 'upstream' | 'network';

/** A classified Neon failure. The message never contains the API key. */
export class NeonApiError extends Error {
  readonly kind: NeonFailureKind;
  readonly status?: number;

  constructor(
    kind: NeonFailureKind,
    message: string,
    options: { status?: number; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'NeonApiError';
    this.kind = kind;
    if (options.status !== undefined) this.status = options.status;
  }
}

/** An explicit 401/403: Neon rejected the key or its permissions. */
export function isNeonPermissionRejection(error: unknown): boolean {
  return (
    error instanceof NeonApiError && (error.kind === 'unauthorized' || error.kind === 'forbidden')
  );
}

/** An unclear answer that must not be read as a permission rejection. */
export function isNeonAmbiguousFailure(error: unknown): boolean {
  return (
    error instanceof NeonApiError && error.kind !== 'unauthorized' && error.kind !== 'forbidden'
  );
}

/** The message of any failure, without inventing a classification. */
export function neonFailureMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** A request the Neon connection layer can answer with a 400. */
export class NeonConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NeonConnectionError';
  }
}
