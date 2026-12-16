import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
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

/** A named scope must be present on a machine principal. */
export function requireScope(scopes: readonly string[], scope: string): void {
  if (!scopes.includes(scope)) throw new ForbiddenException(`Missing scope ${scope}`);
}
