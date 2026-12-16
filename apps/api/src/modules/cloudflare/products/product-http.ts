import { Injectable } from '@nestjs/common';
import {
  CloudflareApiError,
  cloudflareRequest,
  isCloudflarePermissionRejection,
  type CloudflarePage,
} from '../connection/http';
import type { CloudflareAccountAccess } from './product-access';

/** A fetch-shaped function: the global fetch satisfies it, a test stub can too. */
export type CloudflareFetch = (input: string, init?: RequestInit) => Promise<Response>;

export type CloudflareProductsOptions = {
  /** Injectable for tests; defaults to the global fetch. */
  readonly fetch?: CloudflareFetch;
  /** The Cloudflare API root; a test points it at its fake server. */
  readonly baseUrl?: string;
};

/** The Cloudflare API root. */
export const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';

/**
 * One authenticated Cloudflare product request.
 *
 * Tokens are tried in the connection layer's order (effective permission,
 * then primary) and only an explicit 401/403 moves to the next one: a rate
 * limit or timeout is ambiguous and is reported as-is, never retried as if
 * it were a permission problem.
 */
@Injectable()
export class CloudflareProductsHttp {
  private readonly fetchImpl: CloudflareFetch;
  private readonly baseUrl: string;

  constructor(options: CloudflareProductsOptions = {}) {
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.baseUrl = options.baseUrl ?? CLOUDFLARE_API_BASE;
  }

  url(path: string): string {
    return /^https?:/u.test(path) ? path : `${this.baseUrl}${path}`;
  }

  async request<T>(
    access: CloudflareAccountAccess,
    path: string,
    operation: string,
    init: RequestInit = {},
  ): Promise<CloudflarePage<T>> {
    let rejection: unknown;
    for (const candidate of access.tokens) {
      try {
        return await cloudflareRequest<T>({
          fetchImpl: this.fetchImpl,
          url: this.url(path),
          token: candidate.value,
          operation,
          init,
        });
      } catch (error) {
        rejection = error;
        if (!isCloudflarePermissionRejection(error)) throw error;
      }
    }
    throw rejection instanceof Error
      ? rejection
      : new CloudflareApiError('unauthorized', `${operation} was rejected`);
  }
}
