import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  ReadinessService,
  versionInfo,
  type ReadinessReport,
  type VersionInfo,
} from './runtime-health';

/**
 * /ready and /version.
 *
 * /health stays in the ported HealthController: liveness is a plain 200 while
 * /ready judges dependencies and answers 503 when one is down.
 */
@Controller()
export class RuntimeHealthController {
  constructor(private readonly readiness: ReadinessService) {}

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
}
