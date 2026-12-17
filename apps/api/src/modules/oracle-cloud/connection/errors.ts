import type { OracleCloudFailureKind } from '@ostia/contracts';

export type { OracleCloudFailureKind };

/**
 * Why one OCI call failed.
 *
 * `unauthorized` and `forbidden` are explicit permission rejections: OCI
 * answered 401/403. `rate-limited`, `timeout`, `malformed`, `upstream` and
 * `network` are ambiguous: OCI did not say the principal lacks permission,
 * so they must never be reported as a rejection.
 */
export class OracleCloudApiError extends Error {
  readonly kind: OracleCloudFailureKind;
  readonly status?: number;
  readonly service: string;

  constructor(
    kind: OracleCloudFailureKind,
    message: string,
    options: { status?: number; service?: string; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'OracleCloudApiError';
    this.kind = kind;
    this.service = options.service ?? 'oracle-cloud';
    if (options.status !== undefined) this.status = options.status;
  }
}

/** An explicit 401/403: OCI rejected the principal or its permission. */
export function isOracleCloudPermissionRejection(error: unknown): boolean {
  return (
    error instanceof OracleCloudApiError &&
    (error.kind === 'unauthorized' || error.kind === 'forbidden')
  );
}

/** An unclear answer that must not be read as a permission rejection. */
export function isOracleCloudAmbiguousFailure(error: unknown): boolean {
  return (
    error instanceof OracleCloudApiError &&
    (error.kind === 'rate-limited' ||
      error.kind === 'timeout' ||
      error.kind === 'malformed' ||
      error.kind === 'upstream' ||
      error.kind === 'network')
  );
}

/** A request the Oracle Cloud connection layer can answer with a 400. */
export class OracleCloudConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OracleCloudConnectionError';
  }
}
