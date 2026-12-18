import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { FREE_BETA_RULES } from '@ostia/contracts';
import type { BetaAbuseLimit, BetaInvite, BetaInviteCreated, BetaStatus } from '@ostia/contracts';
import { abuseLimitTable } from '../abuse/abuse-limits';
import { AccountData } from '../account/account-data';
import { AuditLog } from '../audit/audit-log';
import { BetaAdmission, type BetaInviteRole } from '../beta/beta-admission';
import { auditActor } from '../identity/principal';
import { OperatorGuard, PlatformAdminGuard, TenantGuard } from '../identity/guards';
import { RequestContext, type RequestContextValue } from '../identity/request-context';
import { WorkspaceStore } from '../workspaces/workspace-store';
import { isRecord } from '../../record';

/**
 * The beta operations surface.
 *
 * Every signed-in operator can read the beta rules and their limits. Invite
 * management is limited to the platform admins configured for the deployment;
 * there is no global admin role, because a Workspace role is not a platform
 * role.
 */
@Controller('beta')
export class BetaController {
  constructor(
    private readonly context: RequestContext,
    private readonly beta: BetaAdmission,
    private readonly workspaces: WorkspaceStore,
    private readonly audit: AuditLog,
    private readonly account: AccountData,
  ) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(TenantGuard, OperatorGuard)
  async status(): Promise<BetaStatus> {
    const principal = this.operator();
    const email = await this.workspaces.emailOf(principal.userId);
    return {
      required: this.beta.required,
      isPlatformAdmin: this.beta.isPlatformAdmin(email ?? ''),
      inviteTtlSeconds: this.beta.inviteTtlSeconds,
      rules: FREE_BETA_RULES,
      abuseLimits: abuseLimitTable() as BetaAbuseLimit[],
      retention: {
        exportTtlSeconds: this.account.retention.exportTtlSeconds,
        deletionRetentionDays: this.account.retention.deletionRetentionDays,
        auditRetentionDays: this.account.retention.auditRetentionDays,
      },
    };
  }

  @Get('invites')
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(TenantGuard, OperatorGuard, PlatformAdminGuard)
  async invites(): Promise<BetaInvite[]> {
    return await this.beta.list();
  }

  @Post('invites')
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(TenantGuard, OperatorGuard, PlatformAdminGuard)
  async createInvite(@Body() body: unknown): Promise<BetaInviteCreated> {
    if (!isRecord(body) || typeof body.email !== 'string') {
      throw new BadRequestException('Provide an email to invite');
    }
    const role = body.role ?? 'owner';
    if (role !== 'owner' && role !== 'admin' && role !== 'member') {
      throw new BadRequestException('role must be owner, admin or member');
    }
    const principal = this.operator();
    let created: BetaInviteCreated;
    try {
      const { invite, token } = await this.beta.invite({
        email: body.email,
        role: role as BetaInviteRole,
        invitedBy: principal.userId,
      });
      created = { invite, token };
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : String(error));
    }
    await this.audit.record({
      workspaceId: this.workspace().id,
      eventKey: `beta.invite.created:${created.invite.id}`,
      actor: auditActor(principal),
      action: 'beta.invite.created',
      subject: created.invite.email,
      metadata: {
        inviteId: created.invite.id,
        role: created.invite.role,
        expiresAt: created.invite.expiresAt,
      },
    });
    return created;
  }

  @Delete('invites/:id')
  @HttpCode(204)
  @UseGuards(TenantGuard, OperatorGuard, PlatformAdminGuard)
  async revokeInvite(@Param('id') id: string): Promise<void> {
    if (!(await this.beta.revoke(id))) throw new NotFoundException('No live invite with that id');
    await this.audit.record({
      workspaceId: this.workspace().id,
      eventKey: `beta.invite.revoked:${id}`,
      actor: auditActor(this.operator()),
      action: 'beta.invite.revoked',
      subject: id,
    });
  }

  private operator() {
    const current = this.context.current() as Extract<RequestContextValue, { kind: 'tenant' }>;
    const principal = current.principal;
    if (principal?.kind !== 'operator_user')
      throw new Error('OperatorGuard admitted a non-operator');
    return principal;
  }

  private workspace() {
    return (this.context.current() as Extract<RequestContextValue, { kind: 'tenant' }>).workspace;
  }
}
