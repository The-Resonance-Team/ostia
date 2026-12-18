import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { isRecord } from '../../record';
import { AbuseLimitExceededError } from '../abuse/abuse-limiter';
import type { AbuseOperation } from '../abuse/abuse-policy';
import { RequestAdmission } from '../abuse/request-admission';
import { AccountData, type AccountProfile } from '../account/account-data';
import { BetaAdminGuard } from '../beta/beta-admin.guard';
import { BetaAdmission, type BetaInvite } from '../beta/beta-admission';
import { OperatorGuard, TenantGuard } from '../identity/guards';
import { RequestContext, type RequestContextValue } from '../identity/request-context';
import type { MembershipRole } from '../workspaces/workspace-store';

const ROLES: readonly MembershipRole[] = ['owner', 'admin', 'member'];

function text(input: Record<string, unknown>, name: string): string {
  const value = input[name];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new BadRequestException(`${name} must be a non-empty string`);
  }
  return value.trim();
}

function optionalText(input: Record<string, unknown>, name: string): string | undefined {
  const value = input[name];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new BadRequestException(`${name} must be a string`);
  return value.trim() === '' ? undefined : value.trim();
}

function role(input: Record<string, unknown>): MembershipRole | undefined {
  const value = input.role;
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !ROLES.includes(value as MembershipRole)) {
    throw new BadRequestException('role must be owner, admin or member');
  }
  return value as MembershipRole;
}

/**
 * Beta operations.
 *
 * The admin routes are platform-operator only (BetaAdminGuard) and manage
 * admission: an email invite redeemed at sign-in, or direct provisioning of a
 * known identity. The tenant route tells a signed-in user what the beta is.
 */
@Controller('beta')
export class BetaController {
  constructor(
    private readonly beta: BetaAdmission,
    private readonly accounts: AccountData,
    private readonly admission: RequestAdmission,
    private readonly context: RequestContext,
  ) {}

  @Post('admin/invites')
  @UseGuards(BetaAdminGuard)
  async createInvite(@Body() body: unknown): Promise<{ invite: BetaInvite; token: string }> {
    const input = isRecord(body) ? body : {};
    await this.admit('beta.invite.create');
    const expiresInSeconds = input.expiresInSeconds;
    if (
      expiresInSeconds !== undefined &&
      (!Number.isSafeInteger(expiresInSeconds) || (expiresInSeconds as number) <= 0)
    ) {
      throw new BadRequestException('expiresInSeconds must be a positive integer');
    }
    return await this.beta.createInvite({
      email: text(input, 'email'),
      invitedBy: 'beta-admin',
      ...(role(input) === undefined ? {} : { role: role(input)! }),
      ...(optionalText(input, 'note') === undefined ? {} : { note: optionalText(input, 'note')! }),
      ...(expiresInSeconds === undefined ? {} : { expiresInSeconds: expiresInSeconds as number }),
    });
  }

  @Get('admin/invites')
  @UseGuards(BetaAdminGuard)
  async listInvites(): Promise<BetaInvite[]> {
    await this.admit('beta.invite.list');
    return await this.beta.listInvites();
  }

  @Post('admin/invites/:id/revoke')
  @UseGuards(BetaAdminGuard)
  async revokeInvite(@Param('id') id: string): Promise<BetaInvite> {
    await this.admit('beta.invite.revoke');
    return await this.beta.revokeInvite(id, 'beta-admin');
  }

  @Post('admin/provision')
  @UseGuards(BetaAdminGuard)
  async provision(@Body() body: unknown) {
    const input = isRecord(body) ? body : {};
    await this.admit('beta.provision');
    return await this.beta.provision({
      identity: {
        issuer: text(input, 'issuer'),
        subject: text(input, 'subject'),
        email: text(input, 'email'),
        ...(optionalText(input, 'displayName') === undefined
          ? {}
          : { displayName: optionalText(input, 'displayName')! }),
      },
      workspaceName: optionalText(input, 'workspaceName') ?? 'Personal Workspace',
      ...(optionalText(input, 'slug') === undefined ? {} : { slug: optionalText(input, 'slug')! }),
    });
  }

  @Post('admin/purge')
  @HttpCode(200)
  @UseGuards(BetaAdminGuard)
  async purge() {
    await this.admit('beta.purge');
    return await this.accounts.purgeExpired();
  }

  @Get('status')
  @UseGuards(TenantGuard, OperatorGuard)
  async status(): Promise<{
    beta: AccountProfile['beta'];
    workspaces: AccountProfile['workspaces'];
    rules: readonly string[];
  }> {
    const profile = await this.accounts.profile(this.operator().userId);
    return {
      beta: profile.beta,
      workspaces: profile.workspaces,
      rules: BETA_RULES,
    };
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

  /**
   * The admin surface has no tenant user; its abuse subject is the stable
   * name of the operator surface, so a token holder cannot exceed the limit
   * by rotating hosts.
   */
  private async admit(operation: AbuseOperation): Promise<void> {
    const outcome = await this.admission.admit({ operation, userId: 'beta-admin' });
    if (!outcome.allowed) {
      if ('retryAfterSeconds' in outcome) {
        throw new AbuseLimitExceededError(operation, outcome.retryAfterSeconds);
      }
      throw new Error(`admission denied: ${outcome.reason}`);
    }
  }
}

/** What the UI states about the free beta; short lines, no marketing. */
export const BETA_RULES = [
  'Free during the beta: one Personal Workspace per user, on its own subdomain.',
  'Access is by invite or administrator provisioning; there is no public sign-up.',
  'Usage is subject to per-user, per-Workspace and per-operation abuse limits.',
  'You can export or delete your account data at any time from Settings.',
  'There is no SLA or support contract during the beta; best-effort support only.',
] as const;
