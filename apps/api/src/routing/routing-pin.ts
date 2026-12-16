import { JsonFile } from '../json-file';
import { isProviderName, type ProviderName } from '../providers/provider';

/**
 * The routing pin: when set, every routed request goes to this Provider.
 *
 * A pin is the dashboard's "use this Provider" switch, stored next to the
 * decision log so it survives a restart. It is not a Pinned request (one
 * request that names a Provider): a pin changes what `POST /notify` without a
 * Provider routes to, and the decision still records `pinned` as its reason.
 */
export class RoutingPin {
  private readonly file: JsonFile<ProviderName | null>;

  constructor(filePath: string) {
    this.file = new JsonFile(
      filePath,
      () => null,
      (raw) => (typeof raw === 'string' && isProviderName(raw) ? raw : undefined),
    );
  }

  get(): ProviderName | null {
    return this.file.get();
  }

  set(provider: ProviderName): ProviderName {
    this.file.set(provider);
    return provider;
  }

  clear(): void {
    this.file.set(null);
  }
}
