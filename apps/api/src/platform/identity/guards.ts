import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { BetaAdmission } from '../beta/beta-admission';
import { WorkspaceStore } from '../workspaces/workspace-store';
import { RequestContext } from './request-context';

/** The request must address a Workspace host that resolved to a tenant. */
@Injectable()
export class TenantGuard implements CanActivate {
  constructor(private readonly context: RequestContext) {}

  canActivate(_execution: ExecutionContext): boolean {
    const current = this.context.current();
    if (!current || current.kind !== 'tenant') throw new NotFoundException('Unknown Workspace');
    return true;
  }
}

/** The request must be a signed-in operator on this Workspace. */
@Injectable()
export class OperatorGuard implements CanActivate {
  constructor(private readonly context: RequestContext) {}

  canActivate(_execution: ExecutionContext): boolean {
    const current = this.context.current();
    if (!current || current.kind !== 'tenant' || current.principal?.kind !== 'operator_user') {
      throw new UnauthorizedException('Sign in to this Workspace');
    }
    return true;
  }
}

/** The request must target the apex host (identity provider callback surface). */
@Injectable()
export class ApexGuard implements CanActivate {
  constructor(private readonly context: RequestContext) {}

  canActivate(_execution: ExecutionContext): boolean {
    const current = this.context.current();
    if (!current || current.kind !== 'apex') throw new NotFoundException('Unknown host');
    return true;
  }
}

/** The request must carry any of the three principal kinds. */
@Injectable()
export class PrincipalGuard implements CanActivate {
  constructor(private readonly context: RequestContext) {}

  canActivate(_execution: ExecutionContext): boolean {
    const current = this.context.current();
    if (!current || current.kind !== 'tenant' || !current.principal) {
      throw new UnauthorizedException('Authentication is required');
    }
    return true;
  }
}

/**
 * The signed-in operator must be a platform admin (OSTIA_PLATFORM_ADMINS).
 *
 * There is no global admin role in the Workspace model: beta operations are a
 * platform concern, so the allowlist is configuration, not a membership.
 */
@Injectable()
export class PlatformAdminGuard implements CanActivate {
  constructor(
    private readonly context: RequestContext,
    private readonly beta: BetaAdmission,
    private readonly workspaces: WorkspaceStore,
  ) {}

  async canActivate(_execution: ExecutionContext): Promise<boolean> {
    const current = this.context.current();
    if (!current || current.kind !== 'tenant' || current.principal?.kind !== 'operator_user') {
      throw new UnauthorizedException('Sign in to this Workspace');
    }
    const email = await this.workspaces.emailOf(current.principal.userId);
    if (!email || !this.beta.isPlatformAdmin(email)) {
      throw new ForbiddenException('Platform admin access is required');
    }
    return true;
  }
}

/** A named scope must be present on a machine principal. */
export function requireScope(scopes: readonly string[], scope: string): void {
  if (!scopes.includes(scope)) throw new ForbiddenException(`Missing scope ${scope}`);
}
