import { Controller, Get, UseGuards } from '@nestjs/common';
import { OperatorGuard, PrincipalGuard, TenantGuard } from '../identity/guards';
import { RequestContext, type RequestContextValue } from '../identity/request-context';

/** The tenant identity surface: what the current host, session and user are. */
@Controller('workspace')
export class PlatformController {
  constructor(private readonly context: RequestContext) {}

  @Get('current')
  @UseGuards(TenantGuard, OperatorGuard)
  current(): {
    workspace: { id: string; slug: string };
    principal: { kind: string; userId: string; role: string };
  } {
    const current = this.context.current() as Extract<RequestContextValue, { kind: 'tenant' }>;
    const principal = current.principal;
    if (principal?.kind !== 'operator_user')
      throw new Error('OperatorGuard admitted a non-operator');
    return {
      workspace: { id: current.workspace.id, slug: current.workspace.slug },
      principal: { kind: principal.kind, userId: principal.userId, role: principal.role },
    };
  }

  /** Proves which of the three principal kinds resolved on this host. */
  @Get('principal')
  @UseGuards(TenantGuard, PrincipalGuard)
  principal(): {
    kind: string;
    workspaceId: string;
    scopes: readonly string[];
  } {
    const current = this.context.current() as Extract<RequestContextValue, { kind: 'tenant' }>;
    const principal = current.principal;
    if (!principal) throw new Error('PrincipalGuard admitted an anonymous request');
    return {
      kind: principal.kind,
      workspaceId: principal.workspaceId,
      scopes: principal.kind === 'operator_user' ? [] : principal.scopes,
    };
  }
}
