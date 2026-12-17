/** Why one AWS call failed. 401/403 are rejections; the rest are ambiguous. */
export type AwsFailureKind =
  'unauthorized' | 'forbidden' | 'rate-limited' | 'timeout' | 'malformed' | 'upstream' | 'network';

/** A classified AWS failure. The message never contains secret material. */
export class AwsApiError extends Error {
  readonly kind: AwsFailureKind;
  readonly status?: number;

  constructor(
    kind: AwsFailureKind,
    message: string,
    options: { status?: number; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'AwsApiError';
    this.kind = kind;
    if (options.status !== undefined) this.status = options.status;
  }
}

/** An explicit 401/403: AWS rejected the key pair or its permissions. */
export function isAwsPermissionRejection(error: unknown): boolean {
  return (
    error instanceof AwsApiError && (error.kind === 'unauthorized' || error.kind === 'forbidden')
  );
}

/** An unclear answer that must not be read as a permission rejection. */
export function isAwsAmbiguousFailure(error: unknown): boolean {
  return (
    error instanceof AwsApiError && error.kind !== 'unauthorized' && error.kind !== 'forbidden'
  );
}

/** The message of any failure, without inventing a classification. */
export function awsFailureMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** A request the AWS connection layer can answer with a 400. */
export class AwsConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AwsConnectionError';
  }
}
