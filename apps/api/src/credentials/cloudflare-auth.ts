import type { FetchLike } from '../capabilities/http';
import type { CloudflareToken } from './cloudflare-connection';
import type { Credentials } from './credentials';

export type CloudflareCandidate = {
  value: string;
  permissions?: number;
  evidenceKey?: string;
  primary?: boolean;
  explicitIssuer?: boolean;
};

export type CloudflareAuth = string | readonly CloudflareCandidate[];
type TokenField = 'cloudflareApiToken' | 'cloudflareR2IssuerToken';

const tokenSets = new WeakMap<Credentials, Partial<Record<TokenField, CloudflareAuth>>>();
type RequestEvidence = { key: string; operation: string; target: string };
type Observation = { accepted: boolean; expiresAt: number };
const evidence = new Map<string, Map<string, Observation>>();
const successfulRequests = new WeakMap<Response, RequestEvidence>();
const evidenceLimit = 2048;
const accessTtlMs = 15 * 60_000;

export function cloudflareCandidates(
  tokens: readonly CloudflareToken[],
  accountId: string,
): CloudflareCandidate[] {
  return tokens
    .filter(({ accounts }) => accounts.includes(accountId))
    .map((token) => ({
      value: token.token,
      permissions: token.permissions?.[accountId],
      evidenceKey: `${token.id}/${accountId}`,
      primary: token.primaryAccountId === accountId,
    }))
    .sort((a, b) => compareCoverage(a, b));
}

function compareCoverage(a: CloudflareCandidate, b: CloudflareCandidate) {
  const score = ({ evidenceKey, permissions }: CloudflareCandidate) => {
    const known = evidenceKey ? evidence.get(evidenceKey) : undefined;
    const observed = known
      ? [...known].filter(
          ([key, value]) =>
            key.startsWith('operation:') && value.accepted && value.expiresAt > Date.now(),
        ).length
      : 0;
    return Math.max(permissions ?? 0, observed);
  };
  return (
    Number(b.explicitIssuer === true) - Number(a.explicitIssuer === true) ||
    score(b) - score(a) ||
    Number(b.primary === true) - Number(a.primary === true)
  );
}

function accessRank(candidate: CloudflareCandidate, key: string) {
  const result = candidate.evidenceKey ? evidence.get(candidate.evidenceKey)?.get(key) : undefined;
  return !result || result.expiresAt <= Date.now() ? 0 : result.accepted ? 1 : -1;
}

export function orderCloudflareCandidates(auth: readonly CloudflareCandidate[], operation: string) {
  const key = `operation:${operation}`;
  return auth.toSorted((a, b) => accessRank(b, key) - accessRank(a, key) || compareCoverage(a, b));
}

export function attachCloudflareAuth(
  credentials: Credentials,
  field: TokenField,
  candidates: readonly CloudflareCandidate[],
) {
  const auth = tokenSets.get(credentials) ?? {};
  auth[field] = candidates;
  tokenSets.set(credentials, auth);
}

export function cloudflareAuth(credentials: Credentials, field: TokenField = 'cloudflareApiToken') {
  return tokenSets.get(credentials)?.[field] ?? credentials[field];
}

export function cloudflareCandidatesOf(auth: CloudflareAuth): readonly CloudflareCandidate[] {
  return typeof auth === 'string' ? [{ value: auth }] : auth;
}

export function cloudflareSecrets(credentials: Credentials) {
  return (['cloudflareApiToken', 'cloudflareR2IssuerToken'] as const).flatMap((field) => {
    const auth = tokenSets.get(credentials)?.[field];
    return auth === undefined ? [] : cloudflareCandidatesOf(auth).map(({ value }) => value);
  });
}

export function cloudflareCredentialFields(credentials: Credentials) {
  const auth = tokenSets.get(credentials);
  return Object.entries(credentials).map(([field, value]) => {
    const candidates = auth?.[field as TokenField];
    if (candidates === undefined) return [field, value];
    const values = cloudflareCandidatesOf(candidates)
      .map((candidate) => candidate.value)
      .sort();
    return [field, values.length === 1 ? values[0] : values];
  });
}

export function isCloudflareAuthRejection(status: number) {
  return status === 401 || status === 403;
}

export function confirmCloudflareAccess(response: Response) {
  const request = successfulRequests.get(response);
  if (request) rememberAccess(request, true);
}

function rememberAccess({ key, operation, target }: RequestEvidence, accepted: boolean) {
  const observed = evidence.get(key) ?? new Map<string, Observation>();
  for (const id of [`operation:${operation}`, target]) {
    observed.delete(id);
    observed.set(id, { accepted, expiresAt: Date.now() + accessTtlMs });
  }
  while (observed.size > 100) observed.delete(observed.keys().next().value!);
  evidence.delete(key);
  evidence.set(key, observed);
  if (evidence.size > evidenceLimit) evidence.delete(evidence.keys().next().value!);
}

/** Only an explicit authorization rejection permits retrying a mutation. */
export async function cloudflareFetch(
  fetchImpl: FetchLike,
  auth: CloudflareAuth,
  operation: string,
  request: (token: string) => readonly [url: string, init?: RequestInit],
): Promise<Response> {
  const candidates = cloudflareCandidatesOf(auth)
    .map((candidate) => {
      const args = request(candidate.value);
      const [url, init] = args;
      const path = url.split('?')[0];
      const jurisdiction = new Headers(init?.headers).get('cf-r2-jurisdiction') ?? '';
      const target = JSON.stringify([init?.method ?? 'GET', operation, path, jurisdiction]);
      return { candidate, args, target };
    })
    .sort(
      (a, b) =>
        accessRank(b.candidate, b.target) - accessRank(a.candidate, a.target) ||
        compareCoverage(a.candidate, b.candidate),
    );
  let rejected: Response | undefined;
  for (const { candidate, args, target } of candidates) {
    if (rejected?.body) await rejected.body.cancel().catch(() => undefined);
    const response = await fetchImpl(...args);
    if (!isCloudflareAuthRejection(response.status)) {
      if (response.ok && candidate.evidenceKey)
        successfulRequests.set(response, { key: candidate.evidenceKey, operation, target });
      return response;
    }
    if (candidate.evidenceKey)
      rememberAccess({ key: candidate.evidenceKey, operation, target }, false);
    rejected = response;
  }
  if (rejected) return rejected;
  throw new Error('No Cloudflare token is configured for this operation');
}
