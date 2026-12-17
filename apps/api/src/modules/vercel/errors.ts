/** Why one Vercel call failed. 401/403 are rejections; the rest are ambiguous. */
export type VercelFailureKind =
  'unauthorized' | 'forbidden' | 'rate-limited' | 'timeout' | 'malformed' | 'upstream' | 'network';

/** A classified Vercel failure. The message never contains the access token. */
export class VercelApiError extends Error {
  readonly kind: VercelFailureKind;
  readonly status?: number;

  constructor(
    kind: VercelFailureKind,
    message: string,
    options: { status?: number; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'VercelApiError';
    this.kind = kind;
    if (options.status !== undefined) this.status = options.status;
  }
}

/** An explicit 401/403: Vercel rejected the token or its permissions. */
export function isVercelPermissionRejection(error: unknown): boolean {
  return (
    error instanceof VercelApiError && (error.kind === 'unauthorized' || error.kind === 'forbidden')
  );
}

/** An unclear answer that must not be read as a permission rejection. */
export function isVercelAmbiguousFailure(error: unknown): boolean {
  return (
    error instanceof VercelApiError && error.kind !== 'unauthorized' && error.kind !== 'forbidden'
  );
}

/** The message of any failure, without inventing a classification. */
export function vercelFailureMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** A request the Vercel connection layer can answer with a 400. */
export class VercelConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VercelConnectionError';
  }
}
