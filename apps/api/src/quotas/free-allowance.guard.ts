import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { HttpException, HttpStatus, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { isCapability, type Capability } from '../providers/capability';
import type { QuotaSnapshot } from './quota';
import { QuotaTracker } from './quota-tracker';

/** Metadata key read by FreeAllowanceGuard. */
export const FREE_ALLOWANCE_KEY = 'control:free-allowance';

/** A fixed Capability, or `request` to read it from the JSON body. */
export type FreeAllowanceScope = Capability | 'request';

/**
 * Marks a command route that must not run once the free allowance is used
 * up.
 *
 * The guard blocks only a proven exhaustion: every Provider Account for the
 * Capability reports zero quota headroom. An unknown quota is not proof -
 * the router still fails closed on it for an unpinned request - so it does
 * not trigger this block. A `destroy` provision is never blocked: freeing
 * resources is how the allowance comes back.
 */
export const EnforceFreeAllowance = (scope: FreeAllowanceScope = 'request') =>
  SetMetadata(FREE_ALLOWANCE_KEY, scope);

/**
 * Refuses a command with 402 Payment Required when every Provider Account
 * for its Capability is out of quota headroom.
 *
 * This runs before routing, so an exhausted allowance answers one clear
 * error instead of a per-Provider failed decision. Read-only and control
 * routes (inventory, whoami, quotas, decisions, pin) are not marked and stay
 * open, so the caller can still see what exists and clear the pin.
 */
@Injectable()
export class FreeAllowanceGuard implements CanActivate {
  constructor(
    private readonly quotas: QuotaTracker,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const scope = this.reflector.getAllAndOverride<FreeAllowanceScope | undefined>(
      FREE_ALLOWANCE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (scope === undefined) return true;

    const request = context.switchToHttp().getRequest<{ body?: unknown }>();
    const body =
      typeof request.body === 'object' && request.body !== null
        ? (request.body as Record<string, unknown>)
        : {};
    const capability = scope === 'request' ? body.capability : scope;
    // A missing or unknown Capability is the handler's 400, not a block.
    if (typeof capability !== 'string' || !isCapability(capability)) return true;
    if (body.action === 'destroy') return true;

    const snapshots = await this.quotas.snapshots(capability);
    if (!isFreeExhausted(snapshots)) return true;
    throw new HttpException(
      {
        statusCode: HttpStatus.PAYMENT_REQUIRED,
        error: 'Payment Required',
        message: `Free allowance exhausted for "${capability}": every Provider Account has zero quota headroom`,
      },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }
}

/**
 * True when there is something to check and every Provider Account is out
 * of headroom.
 *
 * An empty list is not exhaustion (nothing registered, nothing proven), and
 * an unknown headroom (`null`) is not proof either.
 */
export function isFreeExhausted(snapshots: readonly QuotaSnapshot[]): boolean {
  return snapshots.length > 0 && snapshots.every((snapshot) => snapshot.headroomPercent === 0);
}
