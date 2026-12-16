import { isProviderName, PROVIDER_NAMES, type ProviderName } from '../providers/provider';

/** Non-secret network settings per Provider, read from `CONTROL_NETWORK`. */
export type NetworkSettings = Readonly<
  Partial<Record<ProviderName, Readonly<Record<string, string>>>>
>;

/** The environment variable holding the network settings. */
export const NETWORK_CONFIG_ENV = 'CONTROL_NETWORK';

/**
 * Parse `CONTROL_NETWORK`, shaped as `{ "<provider>": { "<setting>": "<value>" } }`.
 *
 * These are network settings a caller may receive (a zone name, a region, a
 * tunnel id) - never credentials. Secrets stay behind the Credential adapters,
 * which is why this configuration is separate from the Credentials file.
 *
 * The shape is validated, not cast: a value is a known Provider name and its
 * settings are strings, so a typo fails loudly here instead of reaching an
 * adapter as `undefined`.
 */
export function parseNetworkSettings(raw: string | undefined): NetworkSettings {
  if (raw === undefined || raw.trim() === '') return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `${NETWORK_CONFIG_ENV} must be valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${NETWORK_CONFIG_ENV} must hold a JSON object`);
  }
  const settings: Partial<Record<ProviderName, Record<string, string>>> = {};
  for (const [provider, value] of Object.entries(parsed)) {
    if (!isProviderName(provider)) {
      throw new Error(
        `${NETWORK_CONFIG_ENV} names unknown provider "${provider}" (known: ${PROVIDER_NAMES.join(', ')})`,
      );
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error(`${NETWORK_CONFIG_ENV}."${provider}" must hold a JSON object`);
    }
    const entries: Record<string, string> = {};
    for (const [name, setting] of Object.entries(value)) {
      if (typeof setting !== 'string') {
        throw new Error(`${NETWORK_CONFIG_ENV}."${provider}"."${name}" must be a string`);
      }
      entries[name] = setting;
    }
    settings[provider] = entries;
  }
  return settings;
}

/**
 * Validate `CONTROL_NETWORK` at boot.
 *
 * A malformed value is a deployment error: failing at startup names it once,
 * instead of answering a 500 on every /network/config request.
 */
export function validateNetworkSettings(
  env: Record<string, string | undefined> = process.env,
): void {
  parseNetworkSettings(env[NETWORK_CONFIG_ENV]);
}
