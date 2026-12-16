import type { CloudflareToken } from './token';
import { CloudflareConnectionError } from './errors';

/** One token that can serve an account, with its evidence. */
export type CloudflareTokenCandidate = {
  readonly value: string;
  readonly permissions?: number;
  readonly evidenceKey?: string;
  readonly primary?: boolean;
  readonly explicitIssuer?: boolean;
};

type Observation = { readonly accepted: boolean; readonly expiresAt: number };

/** How long an observed success or rejection keeps ranking a token. */
const EVIDENCE_TTL_MS = 15 * 60_000;
const EVIDENCE_LIMIT = 2048;

/**
 * In-memory evidence of which token worked for which operation and target.
 *
 * A success ranks a token up for 15 minutes; an explicit rejection ranks it
 * down. Evidence is per process and never persisted: it only orders retries.
 */
export class CloudflareAccessEvidence {
  private readonly evidence = new Map<string, Map<string, Observation>>();

  constructor(private readonly now: () => number = Date.now) {}

  remember(evidenceKey: string, target: string, accepted: boolean): void {
    const observed = this.evidence.get(evidenceKey) ?? new Map<string, Observation>();
    observed.delete(target);
    observed.set(target, { accepted, expiresAt: this.now() + EVIDENCE_TTL_MS });
    while (observed.size > 100) {
      const oldest = observed.keys().next().value;
      if (oldest === undefined) break;
      observed.delete(oldest);
    }
    this.evidence.delete(evidenceKey);
    this.evidence.set(evidenceKey, observed);
    if (this.evidence.size > EVIDENCE_LIMIT) {
      const oldest = this.evidence.keys().next().value;
      if (oldest !== undefined) this.evidence.delete(oldest);
    }
  }

  /** 1 accepted, -1 rejected, 0 unknown or expired. */
  rank(evidenceKey: string | undefined, target: string): number {
    const observation = evidenceKey ? this.evidence.get(evidenceKey)?.get(target) : undefined;
    if (!observation || observation.expiresAt <= this.now()) return 0;
    return observation.accepted ? 1 : -1;
  }

  /** Accepted operations still counted for a token, for coverage ordering. */
  accepted(evidenceKey: string | undefined): number {
    const observed = evidenceKey ? this.evidence.get(evidenceKey) : undefined;
    if (!observed) return 0;
    const now = this.now();
    return [...observed].filter(
      ([target, value]) =>
        target.startsWith('operation:') && value.accepted && value.expiresAt > now,
    ).length;
  }
}

/**
 * Every token that can serve an account, best first.
 *
 * The order is effective permission coverage, then primary account (ADR 0017):
 * a token the operator marked primary for this account wins a tie.
 */
export function cloudflareCandidates(
  tokens: readonly CloudflareToken[],
  accountId: string,
  evidence?: CloudflareAccessEvidence,
): CloudflareTokenCandidate[] {
  return tokens
    .filter(({ accounts }) => accounts.includes(accountId))
    .map((token) => ({
      value: token.token,
      ...(token.permissions?.[accountId] !== undefined && {
        permissions: token.permissions[accountId],
      }),
      evidenceKey: `${token.id}/${accountId}`,
      ...(token.primaryAccountId === accountId && { primary: true }),
    }))
    .sort((a, b) => compareCoverage(a, b, evidence));
}

function compareCoverage(
  a: CloudflareTokenCandidate,
  b: CloudflareTokenCandidate,
  evidence?: CloudflareAccessEvidence,
): number {
  const score = ({ evidenceKey, permissions }: CloudflareTokenCandidate) =>
    Math.max(permissions ?? 0, evidence?.accepted(evidenceKey) ?? 0);
  return (
    Number(b.explicitIssuer === true) - Number(a.explicitIssuer === true) ||
    score(b) - score(a) ||
    Number(b.primary === true) - Number(a.primary === true)
  );
}

/** Reorder candidates for one operation: known successes first, rejections last. */
export function orderCloudflareCandidates(
  candidates: readonly CloudflareTokenCandidate[],
  operation: string,
  evidence?: CloudflareAccessEvidence,
): CloudflareTokenCandidate[] {
  const target = `operation:${operation}`;
  return [...candidates].sort(
    (a, b) =>
      (evidence?.rank(b.evidenceKey, target) ?? 0) - (evidence?.rank(a.evidenceKey, target) ?? 0) ||
      compareCoverage(a, b, evidence),
  );
}

/**
 * Set the operator's primary account for one token (ADR 0017).
 *
 * The account must be one this token has discovered: a primary the token
 * cannot see would silently route nowhere.
 */
export function setCloudflarePrimary(
  tokens: readonly CloudflareToken[],
  tokenId: string,
  accountId: string,
): CloudflareToken[] {
  const id = accountId.toLowerCase();
  const token = tokens.find((entry) => entry.id === tokenId);
  if (!token) throw new CloudflareConnectionError('Choose a saved Cloudflare token.');
  if (!token.accounts.includes(id))
    throw new CloudflareConnectionError('Select an account discovered by this token.');
  return tokens.map((entry) => (entry.id === tokenId ? { ...entry, primaryAccountId: id } : entry));
}
