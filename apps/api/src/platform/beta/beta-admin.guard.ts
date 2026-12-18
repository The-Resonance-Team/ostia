import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { PLATFORM_CONFIG } from '../platform.tokens';
import type { PlatformConfig } from '../platform-config';

function sameToken(given: string, expected: string): boolean {
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * The beta administration surface: a bearer token from
 * OSTIA_BETA_ADMIN_TOKEN, compared in constant time.
 *
 * With no token configured the surface does not exist (404), so a deployment
 * that does not run a beta has nothing to probe. This is a platform operator
 * credential, not a tenant principal: it never grants Workspace data.
 */
@Injectable()
export class BetaAdminGuard implements CanActivate {
  constructor(@Inject(PLATFORM_CONFIG) private readonly config: PlatformConfig) {}

  canActivate(context: ExecutionContext): boolean {
    const expected = (this.config.betaAdminToken ?? '').trim();
    if (expected === '') throw new NotFoundException('Beta administration is not configured');
    const request = context.switchToHttp().getRequest<Request>();
    const match = /^Bearer\s+(\S+)$/u.exec(request.headers.authorization?.trim() ?? '');
    if (!match || !sameToken(match[1]!, expected)) {
      throw new UnauthorizedException('A beta administrator token is required');
    }
    return true;
  }
}
