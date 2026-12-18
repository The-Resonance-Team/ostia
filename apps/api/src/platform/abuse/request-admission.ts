import type { AuditActor } from '../identity/principal';
import { QuotaAdmission } from '../quota/quota-admission';
import type {
  QuotaAdmissionDecision,
  QuotaAdmissionRequest,
  QuotaSettlement,
} from '../quota/quota-contract';
import { AbuseLimiter, type AbuseDecision } from './abuse-limiter';
import type { AbuseOperation } from './abuse-policy';

/** Abuse limits first, then the quota allocator; the first refusal ends it. */
export type RequestAdmissionOutcome =
  | {
      readonly allowed: true;
      readonly reason: 'allowed';
      readonly abuse: AbuseDecision;
      readonly quota?: QuotaAdmissionDecision;
    }
  | {
      readonly allowed: false;
      readonly reason: 'abuse-limit';
      readonly abuse: AbuseDecision;
      readonly retryAfterSeconds: number;
    }
  | {
      readonly allowed: false;
      readonly reason: string;
      readonly abuse: AbuseDecision;
      readonly quota: QuotaAdmissionDecision;
    };

/**
 * The one admission path for an operator or machine request.
 *
 * Abuse limits are per user, Workspace and operation and are checked before
 * any quota is touched: a refused request cannot consume a Provider
 * entitlement. When the request carries a quota need, the allocator
 * (QuotaAdmission) records the decision and its reservation in the ledger, so
 * the spend is explainable afterwards.
 */
export class RequestAdmission {
  constructor(
    private readonly abuse: AbuseLimiter,
    private readonly quota?: QuotaAdmission,
  ) {}

  async admit(input: {
    operation: AbuseOperation;
    userId?: string;
    workspaceId?: string;
    quota?: QuotaAdmissionRequest;
    actor?: AuditActor;
    now?: number;
  }): Promise<RequestAdmissionOutcome> {
    const abuse = await this.abuse.admit({
      operation: input.operation,
      ...(input.userId === undefined ? {} : { userId: input.userId }),
      ...(input.workspaceId === undefined ? {} : { workspaceId: input.workspaceId }),
      ...(input.now === undefined ? {} : { now: input.now }),
    });
    if (!abuse.allowed) {
      return {
        allowed: false,
        reason: 'abuse-limit',
        abuse,
        retryAfterSeconds: abuse.retryAfterSeconds,
      };
    }
    if (!input.quota) return { allowed: true, reason: 'allowed', abuse };
    if (!this.quota) throw new Error('A quota request needs the quota allocator');
    const quota = await this.quota.admit(input.quota, input.actor);
    return quota.allowed
      ? { allowed: true, reason: 'allowed', abuse, quota }
      : { allowed: false, reason: quota.reason, abuse, quota };
  }

  /** Settles the allocator reservation after the operation. */
  async confirm(input: Parameters<QuotaAdmission['confirm']>[0]): Promise<QuotaSettlement> {
    if (!this.quota) throw new Error('A quota settlement needs the quota allocator');
    return await this.quota.confirm(input);
  }

  async release(input: Parameters<QuotaAdmission['release']>[0]): Promise<QuotaSettlement> {
    if (!this.quota) throw new Error('A quota settlement needs the quota allocator');
    return await this.quota.release(input);
  }
}
