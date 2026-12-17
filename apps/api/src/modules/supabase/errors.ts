/** Why one Supabase call failed. 401/403 are rejections; the rest are ambiguous. */
export type SupabaseFailureKind =
  'unauthorized' | 'forbidden' | 'rate-limited' | 'timeout' | 'malformed' | 'upstream' | 'network';

/** A classified Supabase failure. The message never contains a token or key. */
export class SupabaseApiError extends Error {
  readonly kind: SupabaseFailureKind;
  readonly status?: number;
  readonly surface: string;

  constructor(
    kind: SupabaseFailureKind,
    message: string,
    options: { status?: number; surface?: string; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'SupabaseApiError';
    this.kind = kind;
    this.surface = options.surface ?? 'supabase';
    if (options.status !== undefined) this.status = options.status;
  }
}

/** Map an HTTP status to a Supabase failure kind. */
export function supabaseStatusKind(status: number): SupabaseFailureKind {
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 429) return 'rate-limited';
  return 'upstream';
}

/** An explicit 401/403: Supabase rejected the token or its permissions. */
export function isSupabasePermissionRejection(error: unknown): boolean {
  return (
    error instanceof SupabaseApiError &&
    (error.kind === 'unauthorized' || error.kind === 'forbidden')
  );
}

/** An unclear answer that must not be read as a permission rejection. */
export function isSupabaseAmbiguousFailure(error: unknown): boolean {
  return (
    error instanceof SupabaseApiError && error.kind !== 'unauthorized' && error.kind !== 'forbidden'
  );
}

/** The message of any failure, without inventing a classification. */
export function supabaseFailureMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** A request the Supabase connection layer can answer with a 400. */
export class SupabaseConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SupabaseConnectionError';
  }
}
