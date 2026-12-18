import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { AccountDeletionState, AccountExportSummary } from '@ostia/contracts';
import { AbuseLimiter } from '../abuse/abuse-limits';
import { AccountData, type ExportDocument } from '../account/account-data';
import { SqlDatabase } from '../database';
import { auditActor, type OperatorPrincipal } from '../identity/principal';
import { OperatorGuard, TenantGuard } from '../identity/guards';
import { RequestContext, type RequestContextValue } from '../identity/request-context';
import { isRecord } from '../../record';

/**
 * The account data controls: export and deletion.
 *
 * Export needs an owner or admin; requesting deletion is owner-only, and the
 * owner can still cancel or export during the retention window. The Workspace
 * is the account in the beta (one Personal Workspace per user).
 */
@Controller('workspace')
export class AccountDataController {
  constructor(
    private readonly context: RequestContext,
    private readonly account: AccountData,
    private readonly abuse: AbuseLimiter,
    private readonly db: SqlDatabase,
  ) {}

  @Get('exports')
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(TenantGuard, OperatorGuard)
  async exports(): Promise<AccountExportSummary[]> {
    const principal = this.requireRole('owner', 'admin');
    return await this.account.listExports({ workspaceId: principal.workspaceId });
  }

  @Post('exports')
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(TenantGuard, OperatorGuard)
  async createExport(): Promise<AccountExportSummary> {
    const principal = this.requireRole('owner', 'admin');
    await this.limit(principal, 'export.create');
    return await this.account.createExport({
      workspaceId: principal.workspaceId,
      requestedBy: principal.userId,
      actor: auditActor(principal),
    });
  }

  @Get('exports/:id')
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(TenantGuard, OperatorGuard)
  async readExport(@Param('id') id: string): Promise<ExportDocument> {
    const principal = this.requireRole('owner', 'admin');
    const document = await this.account.readExport({ workspaceId: principal.workspaceId, id });
    if (!document) throw new NotFoundException('Export not found or expired');
    return document;
  }

  @Get('deletion')
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(TenantGuard, OperatorGuard)
  async deletion(): Promise<AccountDeletionState | null> {
    const principal = this.requireRole('owner');
    return (await this.account.deletion(principal.workspaceId)) ?? null;
  }

  @Post('deletion')
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(TenantGuard, OperatorGuard)
  async requestDeletion(@Body() body: unknown): Promise<AccountDeletionState> {
    const principal = this.requireRole('owner');
    const reason = isRecord(body) && body.reason !== undefined ? body.reason : undefined;
    if (reason !== undefined && (typeof reason !== 'string' || reason.length > 500)) {
      throw new BadRequestException('reason must be a string of at most 500 characters');
    }
    await this.limit(principal, 'deletion.request');
    return await this.account.requestDeletion({
      workspaceId: principal.workspaceId,
      requestedBy: principal.userId,
      actor: auditActor(principal),
      reason,
    });
  }

  @Delete('deletion')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(TenantGuard, OperatorGuard)
  async cancelDeletion(): Promise<AccountDeletionState> {
    const principal = this.requireRole('owner');
    const state = await this.account.cancelDeletion({
      workspaceId: principal.workspaceId,
      actor: auditActor(principal),
    });
    if (!state) throw new NotFoundException('There is no pending deletion to cancel');
    return state;
  }

  private requireRole(...roles: OperatorPrincipal['role'][]): OperatorPrincipal {
    const current = this.context.current() as Extract<RequestContextValue, { kind: 'tenant' }>;
    const principal = current.principal;
    if (principal?.kind !== 'operator_user')
      throw new Error('OperatorGuard admitted a non-operator');
    if (!roles.includes(principal.role)) {
      throw new ForbiddenException(`This action needs the ${roles.join(' or ')} role`);
    }
    return principal;
  }

  private async limit(
    principal: OperatorPrincipal,
    operation: 'export.create' | 'deletion.request',
  ) {
    const decision = await this.abuse.enforce(this.db, {
      workspaceId: principal.workspaceId,
      operation,
      actor: auditActor(principal),
    });
    if (!decision.allowed) {
      throw new ForbiddenException(
        `The ${operation} limit was reached; retry in ${decision.retryAfterSeconds ?? 1}s`,
      );
    }
  }
}
