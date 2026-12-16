import { ControlApiError } from './control-api';

/**
 * The dashboard's error contract.
 *
 * Every API failure becomes one shape a screen can render: what kind it is,
 * the message, the HTTP status when there was one, and whether retrying can
 * help. The ported features keep using `request()`; this only classifies what
 * it throws so shell-level states agree with feature-level ones.
 */
export type ApiFailureKind =
  | 'offline'
  | 'unauthorized'
  | 'forbidden'
  | 'not-found'
  | 'validation'
  | 'unavailable'
  | 'server'
  | 'unknown';

export type ApiFailure = {
  readonly kind: ApiFailureKind;
  readonly message: string;
  readonly status?: number;
  readonly retryable: boolean;
};

/** Classifies one thrown request error. */
export function apiFailure(error: unknown): ApiFailure {
  const status = error instanceof ControlApiError ? error.status : undefined;
  const message =
    error instanceof Error && error.message !== ''
      ? error.message
      : 'The control center API answered with an unknown error';
  const kind: ApiFailureKind =
    status === undefined
      ? 'offline'
      : status === 401
        ? 'unauthorized'
        : status === 403
          ? 'forbidden'
          : status === 404
            ? 'not-found'
            : status === 400 || status === 422
              ? 'validation'
              : status === 503
                ? 'unavailable'
                : status >= 500
                  ? 'server'
                  : 'unknown';
  return {
    kind,
    message,
    ...(status === undefined ? {} : { status }),
    retryable: kind === 'offline' || kind === 'unavailable' || kind === 'server',
  };
}

/** The one-line title a state renders for a failure kind. */
export const failureTitles: Record<ApiFailureKind, string> = {
  offline: 'Cannot reach the control center API',
  unauthorized: 'Sign in to this Workspace',
  forbidden: 'This Workspace does not allow that',
  'not-found': 'Not found in this Workspace',
  validation: 'The request was rejected',
  unavailable: 'A dependency is unavailable',
  server: 'The control center API failed',
  unknown: 'Unexpected API error',
};
