/** Where the control API listens when `CONTROL_API_URL` is unset. */
export const DEFAULT_CONTROL_API_URL = 'http://127.0.0.1:3001';

/** How long one control API call may take before it is abandoned. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

/** The control API origin, from the environment. */
export function controlApiUrl(env: Record<string, string | undefined> = process.env): string {
  const url = env.CONTROL_API_URL ?? DEFAULT_CONTROL_API_URL;
  return url.replace(/\/+$/u, '');
}

/** The per-request timeout in milliseconds, from the environment. */
export function requestTimeoutMs(env: Record<string, string | undefined> = process.env): number {
  const raw = env.CONTROL_API_TIMEOUT_MS;
  if (raw === undefined || raw.trim() === '') return DEFAULT_REQUEST_TIMEOUT_MS;
  const timeout = Number(raw);
  if (!Number.isInteger(timeout) || timeout <= 0) {
    throw new Error(
      `CONTROL_API_TIMEOUT_MS must be a positive integer, got ${JSON.stringify(raw)}`,
    );
  }
  return timeout;
}
