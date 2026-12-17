/** Why one Grafana Cloud call failed. 401/403 are rejections; the rest are ambiguous. */
export type GrafanaCloudFailureKind =
  'unauthorized' | 'forbidden' | 'rate-limited' | 'timeout' | 'malformed' | 'upstream' | 'network';

/** A classified Grafana Cloud failure. The message never contains the token. */
export class GrafanaCloudApiError extends Error {
  readonly kind: GrafanaCloudFailureKind;
  readonly status?: number;

  constructor(
    kind: GrafanaCloudFailureKind,
    message: string,
    options: { status?: number; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'GrafanaCloudApiError';
    this.kind = kind;
    if (options.status !== undefined) this.status = options.status;
  }
}

/** An explicit 401/403: Grafana Cloud rejected the token or its permissions. */
export function isGrafanaCloudPermissionRejection(error: unknown): boolean {
  return (
    error instanceof GrafanaCloudApiError &&
    (error.kind === 'unauthorized' || error.kind === 'forbidden')
  );
}

/** An unclear answer that must not be read as a permission rejection. */
export function isGrafanaCloudAmbiguousFailure(error: unknown): boolean {
  return (
    error instanceof GrafanaCloudApiError &&
    error.kind !== 'unauthorized' &&
    error.kind !== 'forbidden'
  );
}

/** The message of any failure, without inventing a classification. */
export function grafanaCloudFailureMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** A request the Grafana Cloud connection layer can answer with a 400. */
export class GrafanaCloudConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GrafanaCloudConnectionError';
  }
}
