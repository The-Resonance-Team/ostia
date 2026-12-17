/** Why one Upstash call failed. 401/403 are rejections; the rest are ambiguous. */
export type UpstashFailureKind =
  'unauthorized' | 'forbidden' | 'rate-limited' | 'timeout' | 'malformed' | 'upstream' | 'network';

/** A classified Upstash failure. The message never contains a key or token. */
export class UpstashApiError extends Error {
  readonly kind: UpstashFailureKind;
  readonly status?: number;
  readonly service: string;

  constructor(
    kind: UpstashFailureKind,
    message: string,
    options: { status?: number; service?: string; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'UpstashApiError';
    this.kind = kind;
    this.service = options.service ?? 'upstash';
    if (options.status !== undefined) this.status = options.status;
  }
}

/** An explicit 401/403: Upstash rejected the credentials. */
export function isUpstashPermissionRejection(error: unknown): boolean {
  return (
    error instanceof UpstashApiError &&
    (error.kind === 'unauthorized' || error.kind === 'forbidden')
  );
}

/** An unclear answer that must not be read as a permission rejection. */
export function isUpstashAmbiguousFailure(error: unknown): boolean {
  return (
    error instanceof UpstashApiError && error.kind !== 'unauthorized' && error.kind !== 'forbidden'
  );
}

/** A request the Upstash connection layer can answer with a 400. */
export class UpstashConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UpstashConnectionError';
  }
}
