import type {
  SupabaseAccountSummary,
  SupabaseConnectRequest,
  SupabaseConnectionReport,
  SupabaseScope,
  SupabaseVerification,
} from '@ostia/contracts';
import { summarizeSupabaseAccount, type SupabaseAccountDocument } from './account';
import {
  SupabaseConnectionError,
  isSupabaseAmbiguousFailure,
  isSupabasePermissionRejection,
} from './errors';
import { SUPABASE_API_BASE, supabaseJson, type SupabaseFetch } from './http';
import {
  readSupabaseAccessToken,
  readSupabaseProjectRef,
  readSupabaseScope,
  readSupabaseStorageServiceKey,
} from './scope';

export type SupabaseConnectionOptions = {
  readonly now?: () => Date;
  readonly fetch?: SupabaseFetch;
  readonly timeoutMs?: number;
};

/** One connect result: the new document plus its summary. */
export type SupabaseConnectionResult = {
  readonly document: SupabaseAccountDocument;
  readonly status: SupabaseAccountSummary;
};

type SupabaseProject = {
  readonly id: string;
  readonly ref?: string;
  readonly name?: string;
  readonly organization_slug?: string;
};

/**
 * The Supabase connection layer.
 *
 * The Management API token and the optional storage service key are stored
 * apart, so a storage update never rewrites the management token. The project
 * reference is a scope: every project-scoped surface needs it, and verify
 * proves the token can see it. The service owns no storage.
 */
export class SupabaseConnectionService {
  private readonly now: () => Date;
  private readonly fetchImpl: SupabaseFetch;
  private readonly timeoutMs: number;

  constructor(options: SupabaseConnectionOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  /** One Account's summary; never the access token or the storage key. */
  status(document: SupabaseAccountDocument): SupabaseAccountSummary {
    return summarizeSupabaseAccount(document);
  }

  /** The connection state across Accounts. */
  report(documents: readonly SupabaseAccountDocument[]): SupabaseConnectionReport {
    return {
      configured: documents.length > 0,
      accounts: documents.map((document) => this.status(document)),
      checkedAt: this.now().toISOString(),
    };
  }

  /** Connect or update one Account; the storage key is optional and kept when omitted. */
  connect(
    existing: SupabaseAccountDocument | undefined,
    request: SupabaseConnectRequest,
  ): SupabaseConnectionResult {
    if (typeof request.account !== 'string' || request.account.trim() === '')
      throw new SupabaseConnectionError('Enter an account label.');
    if (['default', '__meta', '__proto__'].includes(request.account))
      throw new SupabaseConnectionError('Choose another account label.');
    const projectRef =
      request.supabaseProjectRef === undefined || request.supabaseProjectRef === ''
        ? existing?.scope.projectRef
        : readSupabaseProjectRef(request.supabaseProjectRef);
    if (projectRef === undefined)
      throw new SupabaseConnectionError('Enter the Supabase project reference.');
    const scope: SupabaseScope = readSupabaseScope({
      projectRef,
      organizationSlug: request.scope?.organizationSlug ?? existing?.scope.organizationSlug,
    });
    const storageServiceKey =
      request.supabaseStorageServiceKey === undefined
        ? existing?.storageServiceKey
        : request.supabaseStorageServiceKey === ''
          ? undefined
          : readSupabaseStorageServiceKey(request.supabaseStorageServiceKey);
    const document: SupabaseAccountDocument = {
      account: request.account,
      accessToken: readSupabaseAccessToken(request.supabaseAccessToken),
      ...(storageServiceKey === undefined ? {} : { storageServiceKey }),
      scope,
    };
    return { document, status: this.status(document) };
  }

  /** Narrow an Account's reads to one project or organization. */
  setScope(document: SupabaseAccountDocument, scope: SupabaseScope): SupabaseConnectionResult {
    const next: SupabaseAccountDocument = { ...document, scope: readSupabaseScope(scope) };
    return { document: next, status: this.status(next) };
  }

  /** Replace only the storage data-plane key; the management token is untouched. */
  setStorageKey(document: SupabaseAccountDocument, key: unknown): SupabaseConnectionResult {
    const storageServiceKey = readSupabaseStorageServiceKey(key);
    const { storageServiceKey: _old, ...rest } = document;
    void _old;
    const next: SupabaseAccountDocument = {
      ...rest,
      ...(storageServiceKey === undefined ? {} : { storageServiceKey }),
    };
    return { document: next, status: this.status(next) };
  }

  /** Forget the storage key; the management plane still reads. */
  clearStorageKey(document: SupabaseAccountDocument): SupabaseConnectionResult {
    const { storageServiceKey: _key, ...rest } = document;
    void _key;
    return { document: rest, status: this.status(rest) };
  }

  /**
   * A bounded read proving the token works and the scoped project is visible.
   *
   * A 401/403 is a rejection; a rate limit, timeout or upstream fault is
   * unavailable, never a rejection. A project the token cannot see is a
   * rejection with its own message.
   */
  async verify(document: SupabaseAccountDocument): Promise<SupabaseVerification> {
    const checkedAt = this.now().toISOString();
    try {
      const { value } = await supabaseJson<readonly SupabaseProject[]>({
        fetchImpl: this.fetchImpl,
        url: `${SUPABASE_API_BASE}/projects`,
        accessToken: document.accessToken,
        operation: 'Supabase project list',
        surface: 'database',
        timeoutMs: this.timeoutMs,
      });
      const scoped = value.find(
        (project) => (project.ref ?? project.id) === document.scope.projectRef,
      );
      if (scoped === undefined)
        return {
          state: 'rejected',
          message: `The token cannot see project ${document.scope.projectRef}.`,
          checkedAt,
        };
      if (
        document.scope.organizationSlug !== undefined &&
        scoped.organization_slug !== document.scope.organizationSlug
      )
        return {
          state: 'rejected',
          message: `Project ${document.scope.projectRef} is not in organization ${document.scope.organizationSlug}.`,
          checkedAt,
        };
      return {
        state: 'verified',
        message: `Supabase accepted the token; project ${scoped.name ?? scoped.ref ?? scoped.id} is visible.`,
        checkedAt,
      };
    } catch (error) {
      if (isSupabasePermissionRejection(error))
        return {
          state: 'rejected',
          message: error instanceof Error ? error.message : 'Supabase rejected the token.',
          checkedAt,
        };
      if (isSupabaseAmbiguousFailure(error))
        return {
          state: 'unavailable',
          message: error instanceof Error ? error.message : 'Supabase could not be checked.',
          checkedAt,
        };
      throw error;
    }
  }
}
