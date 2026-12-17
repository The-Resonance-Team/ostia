/** Why one GitHub call failed. 401/403 are rejections; the rest are ambiguous. */
export type GithubFailureKind =
  'unauthorized' | 'forbidden' | 'rate-limited' | 'timeout' | 'malformed' | 'upstream' | 'network';

/** A classified GitHub failure. The message never contains the token. */
export class GithubApiError extends Error {
  readonly kind: GithubFailureKind;
  readonly status?: number;

  constructor(
    kind: GithubFailureKind,
    message: string,
    options: { status?: number; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'GithubApiError';
    this.kind = kind;
    if (options.status !== undefined) this.status = options.status;
  }
}

/** An explicit 401/403: GitHub rejected the token or its permissions. */
export function isGithubPermissionRejection(error: unknown): boolean {
  return (
    error instanceof GithubApiError && (error.kind === 'unauthorized' || error.kind === 'forbidden')
  );
}

/** An unclear answer that must not be read as a permission rejection. */
export function isGithubAmbiguousFailure(error: unknown): boolean {
  return (
    error instanceof GithubApiError && error.kind !== 'unauthorized' && error.kind !== 'forbidden'
  );
}

/** The message of any failure, without inventing a classification. */
export function githubFailureMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** A request the GitHub connection layer can answer with a 400. */
export class GithubConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GithubConnectionError';
  }
}
