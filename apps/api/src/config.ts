/**
 * The API's own configuration, read from the environment.
 *
 * The API has no public origin by default: it listens on `PORT` (bound to
 * loopback unless `HOST` says otherwise), so `apiUrl` is only reported when
 * the deployment sets `OSTIA_API_URL`.
 */
export const CONTROL_API_URL = process.env.OSTIA_API_URL ?? null;

/** Restrict the Provider directory to Cloudflare, for a Cloudflare-only QA run. */
export const CLOUDFLARE_ONLY_QA = process.env.OSTIA_CLOUDFLARE_ONLY_QA === '1';

/** The dashboard's development origins, allowed when `OSTIA_UI_ORIGIN` is unset. */
export const DEFAULT_UI_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:3100',
  'http://127.0.0.1:3100',
] as const;

/** The origins allowed to call the API: `OSTIA_UI_ORIGIN`, comma-separated. */
export function uiOrigins(env: Record<string, string | undefined> = process.env): string[] {
  const configured = env.OSTIA_UI_ORIGIN;
  if (configured === undefined || configured.trim() === '') return [...DEFAULT_UI_ORIGINS];
  const origins = configured
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin !== '');
  return origins.length === 0 ? [...DEFAULT_UI_ORIGINS] : origins;
}
