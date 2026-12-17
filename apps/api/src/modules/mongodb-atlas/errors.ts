/** Why one Atlas call failed. 401/403 are rejections; the rest are ambiguous. */
export type AtlasFailureKind =
  'unauthorized' | 'forbidden' | 'rate-limited' | 'timeout' | 'malformed' | 'upstream' | 'network';

/** A classified Atlas failure. The message never contains a key. */
export class AtlasApiError extends Error {
  readonly kind: AtlasFailureKind;
  readonly status?: number;

  constructor(
    kind: AtlasFailureKind,
    message: string,
    options: { status?: number; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'AtlasApiError';
    this.kind = kind;
    if (options.status !== undefined) this.status = options.status;
  }
}

/** An explicit 401/403: Atlas rejected the key pair or its permissions. */
export function isAtlasPermissionRejection(error: unknown): boolean {
  return (
    error instanceof AtlasApiError && (error.kind === 'unauthorized' || error.kind === 'forbidden')
  );
}

/** An unclear answer that must not be read as a permission rejection. */
export function isAtlasAmbiguousFailure(error: unknown): boolean {
  return (
    error instanceof AtlasApiError && error.kind !== 'unauthorized' && error.kind !== 'forbidden'
  );
}

/** The message of any failure, without inventing a classification. */
export function atlasFailureMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** A request the Atlas connection layer can answer with a 400. */
export class AtlasConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AtlasConnectionError';
  }
}
