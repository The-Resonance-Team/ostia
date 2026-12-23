#!/usr/bin/env bun
/**
 * Bounded onboarding and concurrency load test for the beta scale.
 *
 * It creates a throwaway PostgreSQL database from DATABASE_URL, applies the
 * repository migrations, boots the real API in-process and measures two
 * things: Workspace onboarding (including five concurrent calls for one
 * identity) and a short mixed request run against /workspace/current,
 * /quotas and /ready. The caps in load-stats.mjs protect a shared machine;
 * the numbers are evidence for docs/runbooks/load-test.md, not a benchmark of
 * the hosting platform.
 *
 * Run it from apps/api so Bun applies the API tsconfig (decorators):
 *   cd apps/api
 *   bun ../../scripts/observability/load-test.mjs --database-url postgres://...
 */
import { SQL } from 'bun';
import { readdirSync, readFileSync } from 'node:fs';
import { Agent, request as httpRequest } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseLoadOptions,
  rankBottlenecks,
  summarizeLatencies,
  UsageError,
} from './load-stats.mjs';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const BASE_DOMAIN = 'ostia.test';

function round(value) {
  return Math.round(value * 10) / 10;
}

/** Runs items with at most concurrency workers. */
async function pool(items, concurrency, run) {
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      await run(items[index], index);
    }
  });
  await Promise.all(workers);
}

/** One GET with an explicit Host header and a keep-alive agent. */
function loadRequest(agent, { port, host, path, cookie }) {
  return new Promise((resolve) => {
    const started = performance.now();
    const request = httpRequest(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method: 'GET',
        agent,
        headers: { host, ...(cookie ? { cookie } : {}) },
      },
      (response) => {
        response.resume();
        response.on('end', () =>
          resolve({ status: response.statusCode ?? 0, durationMs: performance.now() - started }),
        );
      },
    );
    request.on('error', () => resolve({ status: 0, durationMs: performance.now() - started }));
    request.end();
  });
}

async function main() {
  const options = parseLoadOptions(process.argv.slice(2));
  const name = 'ostia_load_' + process.pid + '_' + Math.random().toString(36).slice(2, 8);
  const admin = new SQL(options.databaseUrl);
  const target = new URL(options.databaseUrl);
  target.pathname = '/' + name;
  await admin.unsafe('CREATE DATABASE "' + name + '"');
  const sql = new SQL(target.toString(), { max: 2 });
  let app;
  const agent = new Agent({ keepAlive: true, maxSockets: options.concurrency });
  try {
    const migrations = join(REPO_ROOT, 'packages/db/migrations');
    for (const file of readdirSync(migrations)
      .filter((entry) => entry.endsWith('.sql'))
      .sort()) {
      await sql.unsafe(readFileSync(join(migrations, file), 'utf8'));
    }

    process.env.DATABASE_URL = target.toString();
    process.env.OSTIA_BASE_DOMAIN = BASE_DOMAIN;
    process.env.OSTIA_PUBLIC_SCHEME = 'http';
    process.env.OSTIA_SECURE_COOKIES = '0';
    process.env.OSTIA_ENV = 'load-test';

    const { createApp } = await import('../../apps/api/src/bootstrap.ts');
    const { WorkspaceStore } =
      await import('../../apps/api/src/platform/workspaces/workspace-store.ts');
    const { SessionStore } = await import('../../apps/api/src/platform/identity/session-store.ts');

    app = await createApp();
    await app.listen(0, '127.0.0.1');
    const port = app.getHttpServer().address().port;
    const workspaces = app.get(WorkspaceStore);
    const sessions = app.get(SessionStore);

    // Onboarding: one identity per Workspace, bounded concurrency.
    const identities = Array.from({ length: options.workspaces }, (_, index) => ({
      issuer: 'https://idp.ostia.test',
      subject: 'load-user-' + index,
      email: 'load-' + index + '@example.test',
      displayName: 'Load User ' + index,
    }));
    const onboardingSamples = [];
    const onboarded = [];
    await pool(identities, options.onboardingConcurrency, async (identity) => {
      const started = performance.now();
      const result = await workspaces.onboard({
        identity,
        workspaceName: identity.displayName,
      });
      onboardingSamples.push(performance.now() - started);
      onboarded.push(result);
    });

    // Contended onboarding: concurrent calls for one identity must serialize
    // on the advisory lock and produce exactly one Workspace.
    const contendedIdentity = {
      issuer: 'https://idp.ostia.test',
      subject: 'contended-user',
      email: 'contended@example.test',
      displayName: 'Contended User',
    };
    const contendedStarted = performance.now();
    const contendedResults = await Promise.all(
      Array.from({ length: options.contention }, () =>
        workspaces.onboard({ identity: contendedIdentity, workspaceName: 'Contended Workspace' }),
      ),
    );
    const contendedWallMs = performance.now() - contendedStarted;
    const contendedCreated = contendedResults.filter((result) => result.created).length;
    const contendedSame = new Set(contendedResults.map((result) => result.workspaceId)).size === 1;

    const cookies = [];
    for (const workspace of onboarded) {
      const session = await sessions.createSession({
        workspaceId: workspace.workspaceId,
        userId: workspace.userId,
        host: workspace.host,
        ttlSeconds: 3600,
      });
      cookies.push('ostia_session=' + session.token);
    }

    const endpoints = [
      { name: '/workspace/current', weight: 5, tenant: true },
      { name: '/quotas', weight: 3, tenant: true },
      { name: '/ready', weight: 2, tenant: false },
    ];
    const schedule = endpoints.flatMap((endpoint) => Array(endpoint.weight).fill(endpoint));

    // Warm-up outside the measured window.
    for (let index = 0; index < 10; index += 1) {
      await loadRequest(agent, {
        port,
        host: onboarded[index % onboarded.length].host,
        path: '/workspace/current',
        cookie: cookies[index % cookies.length],
      });
    }

    const samples = new Map();
    let counter = 0;
    const deadline = performance.now() + options.durationSeconds * 1000;
    const measuredStart = performance.now();
    await Promise.all(
      Array.from({ length: options.concurrency }, async () => {
        while (performance.now() < deadline) {
          const endpoint = schedule[counter % schedule.length];
          const workspace = onboarded[counter % onboarded.length];
          const cookie = cookies[counter % cookies.length];
          counter += 1;
          const result = await loadRequest(agent, {
            port,
            host: endpoint.tenant ? workspace.host : BASE_DOMAIN,
            path: endpoint.name,
            cookie: endpoint.tenant ? cookie : undefined,
          });
          const bucket = samples.get(endpoint.name) ?? { durations: [], statuses: {} };
          bucket.durations.push(result.durationMs);
          bucket.statuses[result.status] = (bucket.statuses[result.status] ?? 0) + 1;
          samples.set(endpoint.name, bucket);
        }
      }),
    );
    const measuredMs = performance.now() - measuredStart;

    const byEndpoint = Object.fromEntries(
      [...samples].map(([endpoint, bucket]) => {
        const statuses = Object.fromEntries(
          Object.entries(bucket.statuses).map(([status, count]) => [status, count]),
        );
        const errors = Object.entries(statuses)
          .filter(([status]) => Number(status) < 200 || Number(status) >= 400)
          .reduce((sum, [, count]) => sum + count, 0);
        return [endpoint, { ...summarizeLatencies(bucket.durations), errors, statuses }];
      }),
    );
    const total = Object.values(byEndpoint).reduce((sum, entry) => sum + entry.count, 0);
    const errors = Object.values(byEndpoint).reduce((sum, entry) => sum + entry.errors, 0);

    const report = {
      event: 'load-test.summary',
      sizing: {
        workspaces: options.workspaces,
        onboardingConcurrency: options.onboardingConcurrency,
        requestConcurrency: options.concurrency,
        durationSeconds: options.durationSeconds,
        contention: options.contention,
      },
      onboarding: {
        calls: onboardingSamples.length,
        created: onboarded.filter((workspace) => workspace.created).length,
        ...summarizeLatencies(onboardingSamples),
      },
      contendedOnboarding: {
        calls: options.contention,
        wallMs: round(contendedWallMs),
        created: contendedCreated,
        sameWorkspace: contendedSame,
      },
      requests: {
        total,
        errors,
        requestsPerSecond: round(total / (measuredMs / 1000)),
        wallMs: round(measuredMs),
        byEndpoint,
      },
    };
    report.bottlenecks = rankBottlenecks(report);

    if (options.out) await Bun.write(options.out, JSON.stringify(report, null, 2) + '\n');
    if (options.json) {
      console.log(JSON.stringify(report));
    } else {
      console.log(
        'Load test: ' +
          options.workspaces +
          ' Workspaces, ' +
          options.concurrency +
          ' concurrent requests, ' +
          options.durationSeconds +
          's',
      );
      console.log('Onboarding: ' + JSON.stringify(report.onboarding));
      console.log('Contended onboarding: ' + JSON.stringify(report.contendedOnboarding));
      console.log(
        'Requests: ' +
          total +
          ' total, ' +
          errors +
          ' errors, ' +
          report.requests.requestsPerSecond +
          ' req/s',
      );
      for (const [endpoint, stats] of Object.entries(byEndpoint)) {
        console.log('  ' + endpoint + ': ' + JSON.stringify(stats));
      }
      for (const bottleneck of report.bottlenecks) console.log('Bottleneck: ' + bottleneck);
    }
  } finally {
    agent.destroy();
    if (app) {
      // The app's own pool keeps the event loop alive unless it is closed.
      const { SqlDatabase } = await import('../../apps/api/src/platform/database.ts');
      await app.get(SqlDatabase).close();
      await app.close();
    }
    await sql.close();
    if (!options.keepDatabase) {
      await admin.unsafe('DROP DATABASE IF EXISTS "' + name + '" WITH (FORCE)');
    } else {
      console.log('Kept database ' + name);
    }
    await admin.close();
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(error.message);
      process.exit(2);
    }
    throw error;
  }
}
