/**
 * Runtime configuration of the platform layer (workspaces, ingress, auth).
 *
 * Every value comes from the environment: nothing here names a real host.
 * OSTIA_BASE_DOMAIN is the one domain suffix the app accepts; a host outside
 * it is never treated as a tenant.
 */
export type PlatformConfig = {
  /** The apex domain, e.g. ostia.example. Empty disables tenant routing. */
  readonly baseDomain: string;
  /** Scheme used to build cross-host redirects (http only in tests). */
  readonly publicScheme: 'http' | 'https';
  /** Whether X-Forwarded-Host is trusted (only behind a forwarding ingress). */
  readonly trustProxy: boolean;
  /** Whether session cookies carry Secure. */
  readonly secureCookies: boolean;
  readonly sessionTtlSeconds: number;
  readonly identitySessionTtlSeconds: number;
  readonly handoffTtlSeconds: number;
  /** Exposes the fixture identity provider; never enabled in production. */
  readonly authFixture: boolean;
  /**
   * Bearer token of the beta administration surface (invite, provision,
   * purge). Empty disables the surface: the routes answer 404.
   */
  readonly betaAdminToken?: string;
  /** How long a deleted account's data stays restorable before the purge. */
  readonly accountRetentionDays?: number;
  /** How long a generated account export can be downloaded. */
  readonly exportTtlSeconds?: number;
};

export const DEFAULT_SESSION_TTL_SECONDS = 12 * 60 * 60;
export const DEFAULT_IDENTITY_TTL_SECONDS = 10 * 60;
export const DEFAULT_HANDOFF_TTL_SECONDS = 60;
export const DEFAULT_ACCOUNT_RETENTION_DAYS = 30;
export const DEFAULT_EXPORT_TTL_SECONDS = 24 * 60 * 60;

export function platformConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): PlatformConfig {
  const baseDomain = (env.OSTIA_BASE_DOMAIN ?? '')
    .trim()
    .toLowerCase()
    .replace(/^\.+/u, '')
    .replace(/\.+$/u, '');
  return {
    baseDomain,
    publicScheme: env.OSTIA_PUBLIC_SCHEME === 'http' ? 'http' : 'https',
    trustProxy: env.OSTIA_TRUST_PROXY === '1' || env.OSTIA_TRUST_PROXY === 'true',
    secureCookies: env.OSTIA_SECURE_COOKIES !== '0',
    sessionTtlSeconds: positiveInt(env.OSTIA_SESSION_TTL_SECONDS, DEFAULT_SESSION_TTL_SECONDS),
    identitySessionTtlSeconds: positiveInt(
      env.OSTIA_IDENTITY_TTL_SECONDS,
      DEFAULT_IDENTITY_TTL_SECONDS,
    ),
    handoffTtlSeconds: positiveInt(env.OSTIA_HANDOFF_TTL_SECONDS, DEFAULT_HANDOFF_TTL_SECONDS),
    authFixture: env.OSTIA_AUTH_FIXTURE === '1',
    betaAdminToken: (env.OSTIA_BETA_ADMIN_TOKEN ?? '').trim(),
    accountRetentionDays: positiveInt(
      env.OSTIA_ACCOUNT_RETENTION_DAYS,
      DEFAULT_ACCOUNT_RETENTION_DAYS,
    ),
    exportTtlSeconds: positiveInt(env.OSTIA_EXPORT_TTL_SECONDS, DEFAULT_EXPORT_TTL_SECONDS),
  };
}

function positiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}
