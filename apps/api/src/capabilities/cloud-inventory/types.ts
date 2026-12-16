import type { CredentialAdapter } from '../../credentials/credentials';
import type { FetchLike } from '../http';

export type CloudInventoryOptions = {
  credentials: Pick<CredentialAdapter, 'get'>;
  fetch?: FetchLike;
};
