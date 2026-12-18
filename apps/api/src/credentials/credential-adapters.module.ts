import { Module } from '@nestjs/common';
import { isActiveProviderName } from '../providers/provider';
import { CredentialAccess } from './credential-access';
import { CredentialAdapters } from './credential-adapters';
import { CredentialStore } from './credential-store';
import { STORED_CREDENTIAL_ADAPTERS, storedCredentialAdapters } from './stored-adapters.provider';

@Module({
  providers: [
    CredentialStore,
    {
      provide: STORED_CREDENTIAL_ADAPTERS,
      useValue: storedCredentialAdapters.filter(({ provider }) => isActiveProviderName(provider)),
    },
    CredentialAdapters,
    CredentialAccess,
  ],
  exports: [CredentialAdapters, CredentialAccess],
})
export class CredentialAdaptersModule {}
