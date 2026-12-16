import type {
  Capability,
  CloudflareServiceReadCheck,
  CloudflareServiceReadState,
} from '@ostia/contracts';
import { cloudflareCandidates } from './selection';
import { cloudflareRequest, isCloudflarePermissionRejection } from './http';
import type { CloudflareClientOptions } from './discovery';
import type { CloudflareToken } from './token';

/** One Cloudflare service read the connection layer can prove with a bounded GET. */
export type CloudflareServiceRead = {
  readonly capability: Capability;
  readonly label: string;
  /** The URL to read, or null when there is no Cloudflare read endpoint here. */
  readonly url: ((accountId: string) => string) | null;
  /** Why a null URL is honest, shown to the operator. */
  readonly reason?: string;
};

/**
 * The service reads per Cloudflare Capability.
 *
 * Notifications are sent through a Worker endpoint owned by the email adapter
 * and Monitoring is configuration only, so neither has a read here.
 */
export const CLOUDFLARE_SERVICE_READS: readonly CloudflareServiceRead[] = [
  {
    capability: 'database',
    label: 'D1',
    url: (id) => `/accounts/${id}/d1/database`,
  },
  {
    capability: 'storage',
    label: 'R2',
    url: (id) => `/accounts/${id}/r2/buckets`,
  },
  {
    capability: 'cache',
    label: 'Workers KV',
    url: (id) => `/accounts/${id}/storage/kv/namespaces`,
  },
  {
    capability: 'queue',
    label: 'Queues',
    url: (id) => `/accounts/${id}/queues`,
  },
  {
    capability: 'compute',
    label: 'Workers',
    url: (id) => `/accounts/${id}/workers/scripts`,
  },
  {
    capability: 'network',
    label: 'DNS',
    url: (id) => `/zones?account.id=${id}`,
  },
  {
    capability: 'ai',
    label: 'Workers AI',
    url: (id) => `/accounts/${id}/ai/models/search`,
  },
  {
    capability: 'search',
    label: 'Vectorize',
    url: (id) => `/accounts/${id}/vectorize/v2/indexes`,
  },
  {
    capability: 'notifications',
    label: 'Email Routing',
    url: null,
    reason: 'Cloudflare email is sent through a Worker endpoint owned by the notification adapter.',
  },
  {
    capability: 'monitoring',
    label: 'Workers Logs',
    url: null,
    reason: 'Cloudflare monitoring is configuration only; there is no read-only access check.',
  },
];

export type CloudflareServiceReadInput = {
  readonly accounts: readonly { readonly account: string; readonly id: string }[];
  readonly tokens: readonly CloudflareToken[];
  readonly options?: CloudflareClientOptions;
  readonly now?: () => Date;
};

/**
 * Prove read access per account and Cloudflare service.
 *
 * Each account tries its covering tokens in order. A 401/403 from every token
 * is an explicit `unauthorized`; if any attempt was ambiguous (rate limit,
 * timeout, malformed body, upstream fault) the row is `ambiguous` instead -
 * an unclear answer is never reported as a permission rejection.
 */
export async function checkCloudflareServiceReads({
  accounts,
  tokens,
  options = {},
  now = () => new Date(),
}: CloudflareServiceReadInput): Promise<CloudflareServiceReadCheck[]> {
  const base = (options.baseUrl ?? 'https://api.cloudflare.com/client/v4').replace(/\/+$/u, '');
  const fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const checks: CloudflareServiceReadCheck[] = [];
  for (const { account, id } of accounts) {
    const candidates = cloudflareCandidates(tokens, id);
    for (const read of CLOUDFLARE_SERVICE_READS) {
      const checkedAt = now().toISOString();
      if (read.url === null) {
        checks.push({
          account,
          accountId: id,
          capability: read.capability,
          state: 'unsupported',
          message: read.reason ?? 'No Cloudflare read is available for this service.',
          checkedAt,
        });
        continue;
      }
      if (candidates.length === 0) {
        checks.push({
          account,
          accountId: id,
          capability: read.capability,
          state: 'unauthorized',
          message: 'No Cloudflare token covers this account.',
          checkedAt,
        });
        continue;
      }
      let ambiguous: string | undefined;
      let rejection: string | undefined;
      let verified = false;
      for (const candidate of candidates) {
        try {
          await cloudflareRequest({
            fetchImpl,
            url: `${base}${read.url(id)}`,
            token: candidate.value,
            operation: `Read Cloudflare ${read.label}`,
            timeoutMs: options.timeoutMs,
          });
          verified = true;
          break;
        } catch (error) {
          if (isCloudflarePermissionRejection(error)) {
            rejection = error instanceof Error ? error.message : String(error);
          } else {
            ambiguous = error instanceof Error ? error.message : String(error);
          }
        }
      }
      const state: CloudflareServiceReadState = verified
        ? 'verified'
        : ambiguous !== undefined
          ? 'ambiguous'
          : 'unauthorized';
      checks.push({
        account,
        accountId: id,
        capability: read.capability,
        state,
        message: verified
          ? `Cloudflare accepted the ${read.label} read.`
          : ambiguous !== undefined
            ? ambiguous
            : (rejection ?? `Cloudflare denied the ${read.label} read.`),
        checkedAt,
      });
    }
  }
  return checks;
}

/** The aggregate state of a set of service read checks. */
export function summarizeCloudflareServiceReads(checks: readonly CloudflareServiceReadCheck[]): {
  state: CloudflareServiceReadState;
  verified: number;
  total: number;
  message: string;
} {
  const rows = checks.filter(({ state }) => state !== 'unsupported');
  const verified = rows.filter(({ state }) => state === 'verified').length;
  const total = rows.length;
  const state: CloudflareServiceReadState =
    total === 0
      ? 'unsupported'
      : verified === total
        ? 'verified'
        : verified > 0
          ? 'partial'
          : rows.some(({ state }) => state === 'ambiguous')
            ? 'ambiguous'
            : 'unauthorized';
  const message =
    total === 0
      ? 'No Cloudflare service read is available.'
      : state === 'verified'
        ? `${verified}/${total} Cloudflare service reads verified.`
        : state === 'partial'
          ? `${verified}/${total} Cloudflare service reads verified; the rest need attention.`
          : state === 'ambiguous'
            ? `Cloudflare did not answer ${total - verified}/${total} service reads clearly. Retry before changing the token.`
            : `Cloudflare denied all ${total} service reads (401/403). Check the token permissions.`;
  return { state, verified, total, message };
}
