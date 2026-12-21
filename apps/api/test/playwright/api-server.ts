/**
 * The API side of the Playwright host/auth spec.
 *
 * It prepares a throwaway PostgreSQL database (the repository migrations plus
 * real onboarding of two users through WorkspaceStore), then serves the
 * platform HTTP app on loopback so a browser can walk the ADR 0022 sign-in
 * flow with host mapping for the apex and two tenant subdomains.
 *
 * Run through apps/web/playwright.config.ts; it needs DATABASE_URL.
 */
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SQL } from 'bun';
import type { NextFunction, Request, Response } from 'express';
import { HealthModule } from '../../src/health/health.module';
import { EnvKeyring } from '../../src/platform/credentials/keyring';
import { SqlDatabase } from '../../src/platform/database';
import { PlatformModule } from '../../src/platform/http/platform.module';
import { FixtureIdentityProvider } from '../../src/platform/identity/identity-provider';
import { PlatformIngressMiddleware } from '../../src/platform/identity/platform-ingress.middleware';
import type { PlatformConfig } from '../../src/platform/platform-config';
import { WorkspaceStore } from '../../src/platform/workspaces/workspace-store';

const PORT = Number(process.env.OSTIA_E2E_API_PORT ?? 3001);
const HOST = '127.0.0.1';
const BASE_DOMAIN = process.env.OSTIA_BASE_DOMAIN ?? 'ostia.test';
const DATABASE_URL = process.env.DATABASE_URL;
const DATABASE_NAME = process.env.OSTIA_E2E_DATABASE ?? 'ostia_playwright';
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/** The issuer FixtureIdentityProvider asserts. */
const FIXTURE_ISSUER = 'https://idp.ostia.test';

/** The users the spec signs in; onboarding gives each one a subdomain. */
const USERS = [
  { name: 'Alice', email: 'alice@example.test' },
  { name: 'Bob', email: 'bob@example.test' },
] as const;

if (!DATABASE_URL) {
  console.error('DATABASE_URL is required: the auth spec runs against PostgreSQL.');
  process.exit(1);
}

const databaseUrl = new URL(DATABASE_URL);
databaseUrl.pathname = '/' + DATABASE_NAME;

// Start from an empty database: a previous run (or a killed one) leaves
// nothing behind that could make this run pass for the wrong reason.
const admin = new SQL(DATABASE_URL);
await admin.unsafe('DROP DATABASE IF EXISTS "' + DATABASE_NAME + '" WITH (FORCE)');
await admin.unsafe('CREATE DATABASE "' + DATABASE_NAME + '"');
await admin.close();

const setup = new SQL(databaseUrl.toString());
const migrations = join(REPO_ROOT, 'packages/db/migrations');
for (const file of readdirSync(migrations)
  .filter((entry) => entry.endsWith('.sql'))
  .sort()) {
  await setup.unsafe(readFileSync(join(migrations, file), 'utf8'));
}
await setup.close();

// Onboarding is the real code path, not seed SQL: each user gets a Workspace
// and its subdomain exactly as a first sign-in would create them.
const onboarding = new SqlDatabase(databaseUrl.toString());
const workspaces = new WorkspaceStore(onboarding, BASE_DOMAIN);
for (const user of USERS) {
  const workspace = await workspaces.onboard({
    identity: { issuer: FIXTURE_ISSUER, subject: user.email, email: user.email },
    workspaceName: user.name,
  });
  console.log(
    JSON.stringify({
      event: 'e2e.workspace.onboarded',
      slug: workspace.slug,
      host: workspace.host,
      created: workspace.created,
    }),
  );
}
await onboarding.close();

const config: PlatformConfig = {
  baseDomain: BASE_DOMAIN,
  publicScheme: 'http',
  trustProxy: false,
  // The browser talks plain HTTP to loopback hosts, so the session cookie
  // must be storable; production keeps Secure on.
  secureCookies: false,
  sessionTtlSeconds: 3600,
  identitySessionTtlSeconds: 300,
  handoffTtlSeconds: 60,
  authFixture: true,
};

@Module({
  imports: [
    PlatformModule.forRoot({
      config,
      databaseUrl: databaseUrl.toString(),
      keyring: new EnvKeyring(new Map([['playwright', randomBytes(32)]]), 'playwright'),
      identityProvider: new FixtureIdentityProvider(),
    }),
    HealthModule,
  ],
})
class PlaywrightApiModule {}

const app = await NestFactory.create<NestExpressApplication>(PlaywrightApiModule, {
  logger: ['error', 'warn'],
});
const ingress = app.get(PlatformIngressMiddleware);
app.use((request: Request, response: Response, next: NextFunction) => {
  void ingress.use(request, response, next);
});
app.enableShutdownHooks();
await app.listen(PORT, HOST);
console.log(
  JSON.stringify({
    event: 'e2e.api.listening',
    url: 'http://' + HOST + ':' + String(PORT),
    baseDomain: BASE_DOMAIN,
  }),
);

let closing = false;
async function shutdown(): Promise<void> {
  if (closing) return;
  closing = true;
  await app.close().catch(() => undefined);
  process.exit(0);
}
process.once('SIGTERM', () => void shutdown());
process.once('SIGINT', () => void shutdown());
