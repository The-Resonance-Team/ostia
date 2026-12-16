import { Controller, Get, Query } from '@nestjs/common';
import type { QuotaReport } from '@ostia/contracts';
import { decorateScopes } from '../operations/analytics-coverage';
import { Observations } from '../operations/observations';
import { CAPABILITIES, type Capability } from '../providers/capability';
import { Router } from '../routing/router';
import { QuotaReportService } from './quota-report';

/** `GET /quotas`: headroom per Provider and Capability, `?capability=` to narrow. */
@Controller('quotas')
export class QuotasController {
  constructor(
    private readonly quotas: QuotaReportService,
    private readonly router: Router,
    private readonly observations: Observations,
  ) {}

  @Get()
  async report(@Query('capability') capability?: string): Promise<QuotaReport[]> {
    const reports = await this.quotas.report(
      capability !== undefined && (CAPABILITIES as readonly string[]).includes(capability)
        ? (capability as Capability)
        : undefined,
    );
    const [eligibility, collector] = await Promise.all([
      this.router.scopeEligibility(reports),
      this.observations.collector(),
    ]);
    return decorateScopes(reports, { collector, eligibility });
  }
}
