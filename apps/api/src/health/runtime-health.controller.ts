import { Controller, Get, Header, Res } from '@nestjs/common';
import type { Response } from 'express';
import { renderPrometheus } from '../platform/prometheus';
import { Telemetry } from '../platform/telemetry';
import {
  ReadinessService,
  versionInfo,
  type ReadinessReport,
  type VersionInfo,
} from './runtime-health';

/**
 * /ready, /version and /metrics.
 *
 * /health stays in the ported HealthController: liveness is a plain 200 while
 * /ready judges dependencies and answers 503 when one is down. /metrics
 * exposes the in-process counters in Prometheus text format for the
 * dashboards and alert rules in `infra/observability`.
 */
@Controller()
export class RuntimeHealthController {
  constructor(
    private readonly readiness: ReadinessService,
    private readonly telemetry: Telemetry,
  ) {}

  @Get('ready')
  async ready(@Res({ passthrough: true }) response: Response): Promise<ReadinessReport> {
    const report = await this.readiness.report();
    response.statusCode = report.status === 'ok' ? 200 : 503;
    return report;
  }

  @Get('version')
  version(): VersionInfo {
    return versionInfo();
  }

  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  metrics(): string {
    return renderPrometheus(this.telemetry.snapshot(), versionInfo());
  }
}
