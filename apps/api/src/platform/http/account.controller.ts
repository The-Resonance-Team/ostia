import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { isRecord } from '../../record';
import { AbuseLimitExceededError } from '../abuse/abuse-limiter';
import type { AbuseOperation } from '../abuse/abuse-policy';
import { RequestAdmission } from '../abuse/request-admission';
import {
  AccountData,
  type AccountExportDocument,
  type AccountProfile,
  type DeletionSummary,
  type ExportRecord,
} from '../account/account-data';
import { OperatorGuard, TenantGuard } from '../identity/guards';
import { auditActor } from '../identity/principal';
import { RequestContext, type RequestContextValue } from '../identity/request-context';

/**
 * The signed-in user's own account data on this Workspace host: profile,
 * export documents and deletion.
 *
 * Every route is both a tenant and an operator route - a machine principal
 * has no account to export or delete - and each mutating one passes the
 * admission path first (abuse limits, then the quota allocator when a request
 * spends a Provider entitlement).
 */
@Controller('account')
@UseGuards(TenantGuard, OperatorGuard)
export class AccountController {
  constructor(
    private readonly accounts: AccountData,
    private readonly admission: RequestAdmission,
    private readonly context: RequestContext,
  ) {}

  @Get()
  async profile(): Promise<AccountProfile> {
    return await this.accounts.profile(this.operator().userId);
  }

  @Post('export')
  async requestExport(): Promise<ExportRecord> {
    const tenant = this.tenant();
    await this.admit('account.export');
    return await this.accounts.requestExport({
      userId: this.operator().userId,
      workspaceId: tenant.workspace.id,
      actor: auditActor(this.operator()),
    });
  }

  @Get('exports')
  async listExports(): Promise<ExportRecord[]> {
    return await this.accounts.listExports({
      userId: this.operator().userId,
      workspaceId: this.tenant().workspace.id,
    });
  }

  @Get('exports/:id')
  async readExport(
    @Param('id') id: string,
  ): Promise<{ record: ExportRecord; document: AccountExportDocument }> {
    return await this.accounts.readExport({
      userId: this.operator().userId,
      workspaceId: this.tenant().workspace.id,
      exportId: id,
      actor: auditActor(this.operator()),
    });
  }

  @Delete()
  async deleteAccount(@Body() body: unknown): Promise<DeletionSummary> {
    const input = isRecord(body) ? body : {};
    if (input.confirm !== 'delete') {
      throw new BadRequestException('Send { "confirm": "delete" } to delete the account');
    }
    await this.admit('account.delete');
    return await this.accounts.deleteAccount({
      userId: this.operator().userId,
      actor: auditActor(this.operator()),
    });
  }

  private tenant(): Extract<RequestContextValue, { kind: 'tenant' }> {
    return this.context.current() as Extract<RequestContextValue, { kind: 'tenant' }>;
  }

  private operator() {
    const principal = this.tenant().principal;
    if (principal?.kind !== 'operator_user') {
      throw new Error('OperatorGuard admitted a non-operator');
    }
    return principal;
  }

  private async admit(operation: AbuseOperation): Promise<void> {
    const outcome = await this.admission.admit({
      operation,
      userId: this.operator().userId,
      workspaceId: this.tenant().workspace.id,
    });
    if (!outcome.allowed) {
      if ('retryAfterSeconds' in outcome) {
        throw new AbuseLimitExceededError(operation, outcome.retryAfterSeconds);
      }
      throw new Error(`admission denied: ${outcome.reason}`);
    }
  }
}
