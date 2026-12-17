/** Why one Azure call failed. 401/403 are rejections; the rest are ambiguous. */
export type AzureFailureKind =
  'unauthorized' | 'forbidden' | 'rate-limited' | 'timeout' | 'malformed' | 'upstream' | 'network';

/** A classified Azure failure. The message never contains the client secret. */
export class AzureApiError extends Error {
  readonly kind: AzureFailureKind;
  readonly status?: number;

  constructor(
    kind: AzureFailureKind,
    message: string,
    options: { status?: number; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'AzureApiError';
    this.kind = kind;
    if (options.status !== undefined) this.status = options.status;
  }
}

/** An explicit 401/403: Azure rejected the principal or its permissions. */
export function isAzurePermissionRejection(error: unknown): boolean {
  return (
    error instanceof AzureApiError && (error.kind === 'unauthorized' || error.kind === 'forbidden')
  );
}

/** An unclear answer that must not be read as a permission rejection. */
export function isAzureAmbiguousFailure(error: unknown): boolean {
  return (
    error instanceof AzureApiError && error.kind !== 'unauthorized' && error.kind !== 'forbidden'
  );
}

/** The message of any failure, without inventing a classification. */
export function azureFailureMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** A request the Azure connection layer can answer with a 400. */
export class AzureConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AzureConnectionError';
  }
}
