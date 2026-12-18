import { request } from './control-api';

/** The account surface of the tenant API (apps/api platform/account). */
export type AccountWorkspace = {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly host: string;
  readonly role: 'owner' | 'admin' | 'member';
};

export type AccountProfile = {
  readonly user: {
    readonly id: string;
    readonly email: string;
    readonly displayName: string | null;
    readonly createdAt: string;
  };
  readonly workspaces: readonly AccountWorkspace[];
  readonly beta: {
    readonly plan: 'free-beta';
    readonly admitted: boolean;
    readonly retentionDays: number;
    readonly exportTtlSeconds: number;
  };
};

export type ExportRecord = {
  readonly id: string;
  readonly workspaceId: string;
  readonly bytes: number;
  readonly checksum: string;
  readonly createdAt: string;
  readonly expiresAt: string;
};

export type AccountExportDocument = {
  readonly format: 'ostia.account-export';
  readonly version: number;
  readonly generatedAt: string;
  readonly note: string;
  readonly [section: string]: unknown;
};

export type DeletionSummary = {
  readonly requestedAt: string;
  readonly purgeAfter: string;
  readonly workspacesMarked: readonly string[];
  readonly workspacesLeft: readonly string[];
  readonly workspacesKept: readonly string[];
};

/** `GET /account`: the signed-in user's profile and beta terms. */
export function fetchAccount(signal?: AbortSignal): Promise<AccountProfile> {
  return request<AccountProfile>('/account', { signal });
}

/** `POST /account/export`: generates and stores one export document. */
export function requestAccountExport(): Promise<ExportRecord> {
  return request<ExportRecord>('/account/export', { method: 'POST' });
}

/** `GET /account/exports/{id}`: the stored document, before its TTL. */
export function fetchAccountExport(
  id: string,
): Promise<{ record: ExportRecord; document: AccountExportDocument }> {
  return request(`/account/exports/${encodeURIComponent(id)}`);
}

/** `DELETE /account`: requests deletion; the data is purged after retention. */
export function deleteAccount(): Promise<DeletionSummary> {
  return request<DeletionSummary>('/account', {
    method: 'DELETE',
    body: JSON.stringify({ confirm: 'delete' }),
  });
}
