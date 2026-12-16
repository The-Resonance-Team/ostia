import type {
  AccessKeyIssued,
  AccessKeyIssueRequest,
  AccessKeyIssuanceOptions,
  AccessKeySummary,
} from '@ostia/contracts';
import { request } from '@/lib/control-api';
import { scopedHref } from '@/lib/control-links';

export function fetchAccessKeys(signal?: AbortSignal) {
  return request<AccessKeySummary[]>('/access-keys', { signal });
}

export function fetchIssuanceOptions(
  selection: { catalogId?: string; flowId?: string },
  signal?: AbortSignal,
) {
  return request<AccessKeyIssuanceOptions>(scopedHref('/access-keys/issuance', selection), {
    signal,
  });
}

export function issueAccessKey(input: AccessKeyIssueRequest, operationId?: string) {
  return request<AccessKeyIssued>('/access-keys', {
    method: 'POST',
    body: JSON.stringify(input),
    headers: operationId ? { 'idempotency-key': operationId } : undefined,
  });
}

export function rotateAccessKey(id: string, expiresAt: string) {
  return request<AccessKeyIssued>(`/access-keys/${encodeURIComponent(id)}/rotate`, {
    method: 'POST',
    body: JSON.stringify({ expiresAt }),
  });
}

export function revokeAccessKey(id: string) {
  return request<void>(`/access-keys/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
