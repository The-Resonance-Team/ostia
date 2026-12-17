/** Why one Turso call failed. 401/403 are rejections; the rest are ambiguous. */
export type TursoFailureKind =
  'unauthorized' | 'forbidden' | 'rate-limited' | 'timeout' | 'malformed' | 'upstream' | 'network';

/** A classified Turso failure. The message never contains the platform token. */
export class TursoApiError extends Error {
  readonly kind: TursoFailureKind;
  readonly status?: number;

  constructor(
    kind: TursoFailureKind,
    message: string,
    options: { status?: number; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'TursoApiError';
    this.kind = kind;
    if (options.status !== undefined) this.status = options.status;
  }
}

/** An explicit 401/403: Turso rejected the token or its permissions. */
export function isTursoPermissionRejection(error: unknown): boolean {
  return (
    error instanceof TursoApiError && (error.kind === 'unauthorized' || error.kind === 'forbidden')
  );
}

/** An unclear answer that must not be read as a permission rejection. */
export function isTursoAmbiguousFailure(error: unknown): boolean {
  return (
    error instanceof TursoApiError && error.kind !== 'unauthorized' && error.kind !== 'forbidden'
  );
}

/** The message of any failure, without inventing a classification. */
export function tursoFailureMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** A request the Turso connection layer can answer with a 400. */
export class TursoConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TursoConnectionError';
  }
}
