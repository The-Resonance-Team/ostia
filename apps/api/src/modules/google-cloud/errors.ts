/** Why one Google Cloud call failed. 401/403 are rejections; the rest are ambiguous. */
export type GoogleCloudFailureKind =
  'unauthorized' | 'forbidden' | 'rate-limited' | 'timeout' | 'malformed' | 'upstream' | 'network';

/** A classified Google Cloud failure. The message never contains the key. */
export class GoogleCloudApiError extends Error {
  readonly kind: GoogleCloudFailureKind;
  readonly status?: number;

  constructor(
    kind: GoogleCloudFailureKind,
    message: string,
    options: { status?: number; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'GoogleCloudApiError';
    this.kind = kind;
    if (options.status !== undefined) this.status = options.status;
  }
}

/** An explicit 401/403: Google rejected the service account or its permissions. */
export function isGoogleCloudPermissionRejection(error: unknown): boolean {
  return (
    error instanceof GoogleCloudApiError &&
    (error.kind === 'unauthorized' || error.kind === 'forbidden')
  );
}

/** An unclear answer that must not be read as a permission rejection. */
export function isGoogleCloudAmbiguousFailure(error: unknown): boolean {
  return (
    error instanceof GoogleCloudApiError &&
    error.kind !== 'unauthorized' &&
    error.kind !== 'forbidden'
  );
}

/** The message of any failure, without inventing a classification. */
export function googleCloudFailureMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** A request the Google Cloud connection layer can answer with a 400. */
export class GoogleCloudConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GoogleCloudConnectionError';
  }
}
