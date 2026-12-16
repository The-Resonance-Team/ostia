import { Injectable } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { Telemetry } from '../platform/telemetry';

export type CheckState = 'ok' | 'skipped' | 'down';

export type CheckResult = {
  name: string;
  required: boolean;
  state: CheckState;
  detail: string;
  durationMs: number;
};

export type ReadinessReport = {
  status: 'ok' | 'degraded';
  environment: string;
  checks: CheckResult[];
};

export type ProbeResult = { state: CheckState; detail: string };

/** One readiness dependency. A probe reports skipped when it is not configured. */
export type ReadinessProbe = {
  name: string;
  required: boolean;
  check(): Promise<ProbeResult>;
};

export type VersionInfo = {
  name: string;
  version: string;
  sha: string;
  environment: string;
  builtAt: string | null;
};

const PACKAGE_NAME = '@ostia/api';

/** The workspace version, read from this app's manifest at runtime. */
export function packageVersion(): string {
  const manifest = JSON.parse(
    readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
  ) as { version?: string };
  return manifest.version ?? '0.0.0';
}

/**
 * What /version reports. The release pipeline sets GIT_SHA and BUILT_AT; a
 * local run reports the manifest version and a development environment.
 */
export function versionInfo(
  env: Record<string, string | undefined> = process.env,
  version: string = packageVersion(),
): VersionInfo {
  return {
    name: PACKAGE_NAME,
    version,
    sha: env.GIT_SHA ?? env.OSTIA_GIT_SHA ?? 'unknown',
    environment: env.OSTIA_ENV ?? 'development',
    builtAt: env.BUILT_AT ?? env.OSTIA_BUILT_AT ?? null,
  };
}

function withTimeout<T>(promise: Promise<T>, milliseconds: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(what + ' timed out')), milliseconds);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** Hosted state: checks DATABASE_URL when the platform has configured it. */
export function stateProbe(env: Record<string, string | undefined> = process.env): ReadinessProbe {
  return {
    name: 'state',
    required: true,
    async check() {
      const url = env.DATABASE_URL;
      if (!url) {
        return {
          state: 'skipped',
          detail: 'DATABASE_URL is not set; hosted state is wired in Wave 2',
        };
      }
      const { SQL } = await import('bun');
      const sql = new SQL(url, { max: 1 });
      try {
        await withTimeout(sql`SELECT 1`, 3_000, 'state check');
        return { state: 'ok', detail: 'PostgreSQL answered SELECT 1' };
      } finally {
        await sql.close();
      }
    },
  };
}

/** The optional MySQL proxy: checked only when its status URL is configured. */
export function proxyProbe(env: Record<string, string | undefined> = process.env): ReadinessProbe {
  return {
    name: 'proxy',
    required: false,
    async check() {
      const url = env.PROXY_STATUS_URL;
      if (!url) return { state: 'skipped', detail: 'PROXY_STATUS_URL is not set' };
      const token = env.PROXY_STATUS_TOKEN;
      const response = await withTimeout(
        fetch(url, {
          headers: token ? { 'x-proxy-status-token': token } : {},
          signal: AbortSignal.timeout(2_500),
        }),
        3_000,
        'proxy check',
      );
      if (!response.ok)
        return { state: 'down', detail: 'proxy status returned ' + response.status };
      const body = (await response.json()) as { lastError?: string | null };
      return body.lastError
        ? { state: 'down', detail: 'proxy last error: ' + body.lastError }
        : { state: 'ok', detail: 'proxy status answered' };
    },
  };
}

/** Telemetry is in-process in Wave 1.2, so it is ready whenever the API is. */
export function telemetryProbe(telemetry: Telemetry): ReadinessProbe {
  return {
    name: 'telemetry',
    required: true,
    async check() {
      telemetry.count('readiness.telemetry');
      return { state: 'ok', detail: 'structured logs and counters are in-process' };
    },
  };
}

export function defaultProbes(
  telemetry: Telemetry,
  env: Record<string, string | undefined> = process.env,
): ReadinessProbe[] {
  return [stateProbe(env), proxyProbe(env), telemetryProbe(telemetry)];
}

/**
 * Runs every readiness probe and judges the process.
 *
 * A skipped probe is not a failure: it says the dependency is not configured
 * yet. A down probe makes the process unready (HTTP 503) so a load balancer
 * stops sending traffic.
 */
@Injectable()
export class ReadinessService {
  private readonly probes: ReadinessProbe[];

  constructor(
    private readonly telemetry: Telemetry,
    probes?: ReadinessProbe[],
  ) {
    this.probes = probes ?? defaultProbes(telemetry);
  }

  async report(): Promise<ReadinessReport> {
    const checks = await Promise.all(
      this.probes.map(async (probe): Promise<CheckResult> => {
        const started = performance.now();
        try {
          const result = await probe.check();
          return {
            name: probe.name,
            required: probe.required,
            ...result,
            durationMs: Math.round((performance.now() - started) * 100) / 100,
          };
        } catch (error) {
          return {
            name: probe.name,
            required: probe.required,
            state: 'down',
            detail: error instanceof Error ? error.message : String(error),
            durationMs: Math.round((performance.now() - started) * 100) / 100,
          };
        }
      }),
    );
    const status = checks.some((check) => check.required && check.state === 'down')
      ? 'degraded'
      : 'ok';
    this.telemetry.log(status === 'ok' ? 'info' : 'warn', 'readiness.checked', {
      status,
      checks: checks.map((check) => ({ name: check.name, state: check.state })),
    });
    return {
      status,
      environment: process.env.OSTIA_ENV ?? 'development',
      checks,
    };
  }
}
