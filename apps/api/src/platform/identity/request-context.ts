import { AsyncLocalStorage } from 'node:async_hooks';
import type { Principal } from './principal';

export type WorkspaceSummary = { readonly id: string; readonly slug: string };

/** What the ingress established for one request, in one place. */
export type RequestScope =
  | { readonly kind: 'apex'; readonly host: string }
  | { readonly kind: 'tenant'; readonly host: string; readonly workspace: WorkspaceSummary }
  | { readonly kind: 'untrusted'; readonly host: string };

export type RequestContextValue = RequestScope & {
  readonly principal?: Principal;
};

/** Per-request state carried from the ingress middleware to guards and controllers. */
export class RequestContext {
  private readonly storage = new AsyncLocalStorage<RequestContextValue>();

  current(): RequestContextValue | undefined {
    return this.storage.getStore();
  }

  run<T>(value: RequestContextValue, callback: () => T): T {
    return this.storage.run(value, callback);
  }
}
