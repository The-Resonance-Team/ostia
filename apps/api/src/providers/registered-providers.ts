import { CLOUDFLARE_ONLY_QA } from '../config';
import { CloudflareConnectionModule } from '../modules/cloudflare/connection/cloudflare-connection.module';
import { CloudflareProductsModule } from '../modules/cloudflare/products/cloudflare-products.module';
import { Context7Module } from '../modules/context7/context7.module';
import { FirecrawlModule } from '../modules/firecrawl/firecrawl.module';
import { NeonModule } from '../modules/neon/neon.module';
import { OracleCloudConnectionModule } from '../modules/oracle-cloud/connection/oracle-cloud-connection.module';
import { ResendModule } from '../modules/resend/resend.module';
import { SupabaseModule } from '../modules/supabase/supabase.module';
import { TursoModule } from '../modules/turso/turso.module';
import { AtlasModule } from '../modules/mongodb-atlas/mongodb-atlas.module';
import { AwsModule } from '../modules/aws/aws.module';
import { AzureModule } from '../modules/azure/azure.module';
import { GithubModule } from '../modules/github/github.module';
import { GoogleCloudModule } from '../modules/google-cloud/google-cloud.module';
import { GrafanaCloudModule } from '../modules/grafana-cloud/grafana-cloud.module';
import { SentryModule } from '../modules/sentry/sentry.module';
import { VercelModule } from '../modules/vercel/vercel.module';
import { OracleCloudProductsModule } from '../modules/oracle-cloud/products/oracle-cloud-products.module';
import { UpstashConnectionModule } from '../modules/upstash/connection/upstash-connection.module';
import { UpstashProductsModule } from '../modules/upstash/products/upstash-products.module';
import { defineProvider, type ProviderRegistration } from './provider-registration';
import { isDisabledProvider } from './provider';
import { PROVIDERS } from './provider-catalog';

/**
 * Every Provider this API registers, in directory order.
 *
 * This array is the composition root's input: adding a Provider means adding
 * its registration (and, from Wave 3 on, its public module here), not editing
 * the directory. `OSTIA_PROVIDERS` narrows the list for a QA deployment.
 *
 * A Provider named in `DISABLED_PROVIDER_NAMES` is filtered out after its
 * registration is built: the module mapping below stays intact, so removing
 * the name from that list is the whole re-enable change
 * (docs/architecture/module-boundaries.md).
 */
export const PROVIDER_REGISTRATIONS: readonly ProviderRegistration[] = PROVIDERS.map(({ name }) =>
  defineProvider({
    name,
    ...(name === 'cloudflare' && {
      modules: [CloudflareConnectionModule, CloudflareProductsModule],
    }),
    ...(name === 'oracle-cloud' && {
      modules: [OracleCloudConnectionModule, OracleCloudProductsModule],
    }),
    ...(name === 'upstash' && {
      modules: [UpstashConnectionModule, UpstashProductsModule],
    }),
    ...(name === 'firecrawl' && {
      modules: [FirecrawlModule],
    }),
    ...(name === 'context7' && {
      modules: [Context7Module],
    }),
    ...(name === 'resend' && {
      modules: [ResendModule],
    }),
    ...(name === 'neon' && {
      modules: [NeonModule],
    }),
    ...(name === 'supabase' && {
      modules: [SupabaseModule],
    }),
    ...(name === 'turso' && {
      modules: [TursoModule],
    }),
    ...(name === 'mongodb-atlas' && {
      modules: [AtlasModule],
    }),
    ...(name === 'aws' && {
      modules: [AwsModule],
    }),
    ...(name === 'google-cloud' && {
      modules: [GoogleCloudModule],
    }),
    ...(name === 'azure' && {
      modules: [AzureModule],
    }),
    ...(name === 'vercel' && {
      modules: [VercelModule],
    }),
    ...(name === 'github' && {
      modules: [GithubModule],
    }),
    ...(name === 'grafana-cloud' && {
      modules: [GrafanaCloudModule],
    }),
    ...(name === 'sentry' && {
      modules: [SentryModule],
    }),
  }),
).filter(({ name }) => !isDisabledProvider(name));

/**
 * The registrations a deployment enables.
 *
 * With no selection every registration is enabled; `OSTIA_PROVIDERS` is a
 * comma-separated allowlist, and the Cloudflare-only QA switch narrows it
 * further. An unknown name is an error, not a silently empty directory, and a
 * temporarily disabled Provider is refused explicitly so the allowlist can
 * never re-enable it by accident.
 */
export function enabledProviderRegistrations(
  env: Record<string, string | undefined> = process.env,
  registrations: readonly ProviderRegistration[] = PROVIDER_REGISTRATIONS,
): ProviderRegistration[] {
  if (CLOUDFLARE_ONLY_QA) {
    return registrations.filter(({ name }) => name === 'cloudflare');
  }
  const selected = (env.OSTIA_PROVIDERS ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '');
  if (selected.length === 0) return [...registrations];
  const known = new Set<string>(registrations.map(({ name }) => name));
  for (const name of selected) {
    if (isDisabledProvider(name)) {
      throw new Error(
        `Provider "${name}" is temporarily disabled and cannot be enabled with OSTIA_PROVIDERS (see docs/architecture/module-boundaries.md)`,
      );
    }
    if (!known.has(name)) throw new Error(`Unknown Provider "${name}" in OSTIA_PROVIDERS`);
  }
  return registrations.filter(({ name }) => selected.includes(name));
}
