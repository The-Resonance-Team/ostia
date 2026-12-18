import { Module, type DynamicModule } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { AbuseLimiter } from '../abuse/abuse-limits';
import { AccountData, accountDataConfigFromEnv } from '../account/account-data';
import { AuditLog } from '../audit/audit-log';
import { BetaAdmission, betaAdmissionConfigFromEnv } from '../beta/beta-admission';
import { AuditOutbox } from '../audit/audit-outbox';
import { FlowCatalog } from '../flows/flow-catalog';
import { FlowKeys } from '../flows/flow-keys';
import { JobQueue } from '../jobs/job-queue';
import { QuotaAdmission } from '../quota/quota-admission';
import { PlatformErrorFilter } from './platform-error.filter';
import { CredentialStore } from '../credentials/credential-store';
import { keyringFromEnvironment, type Keyring } from '../credentials/keyring';
import { SqlDatabase } from '../database';
import { AuthService } from '../identity/auth-service';
import {
  ApexGuard,
  OperatorGuard,
  PlatformAdminGuard,
  PrincipalGuard,
  TenantGuard,
} from '../identity/guards';
import {
  FixtureIdentityProvider,
  UnavailableIdentityProvider,
  type IdentityProvider,
} from '../identity/identity-provider';
import { Ingress } from '../identity/ingress';
import { PlatformIngressMiddleware } from '../identity/platform-ingress.middleware';
import { PrincipalStore } from '../identity/principal-store';
import { RequestContext } from '../identity/request-context';
import { SessionStore } from '../identity/session-store';
import { AccountDataController } from './account-data.controller';
import { AuthController } from './auth.controller';
import { BetaController } from './beta.controller';
import { CredentialsController } from './credentials.controller';
import { PlatformController } from './platform.controller';
import { platformConfigFromEnv, type PlatformConfig } from '../platform-config';
import { IDENTITY_PROVIDER, KEYRING, PLATFORM_CONFIG } from '../platform.tokens';
import { WorkspaceStore } from '../workspaces/workspace-store';

export type PlatformModuleOptions = {
  readonly config?: PlatformConfig;
  readonly databaseUrl?: string;
  readonly keyring?: Keyring;
  readonly identityProvider?: IdentityProvider;
};

/**
 * Workspaces, ingress, the three principal kinds and the Credential store.
 *
 * Every dependency is injectable so an integration test can point the same
 * module at a throwaway PostgreSQL database and a fake keyring, while the
 * running app reads its configuration from the environment.
 */
@Module({})
export class PlatformModule {
  static forRoot(options: PlatformModuleOptions = {}): DynamicModule {
    const config = options.config ?? platformConfigFromEnv();
    const databaseUrl = options.databaseUrl ?? process.env.DATABASE_URL;
    const keyring = options.keyring ?? keyringFromEnvironment(process.env);
    const identityProvider =
      options.identityProvider ??
      (config.authFixture ? new FixtureIdentityProvider() : new UnavailableIdentityProvider());

    return {
      module: PlatformModule,
      global: true,
      providers: [
        { provide: PLATFORM_CONFIG, useValue: config },
        { provide: KEYRING, useValue: keyring },
        { provide: IDENTITY_PROVIDER, useValue: identityProvider },
        { provide: SqlDatabase, useFactory: () => new SqlDatabase(databaseUrl) },
        {
          provide: BetaAdmission,
          useFactory: (db: SqlDatabase) => new BetaAdmission(db, betaAdmissionConfigFromEnv()),
          inject: [SqlDatabase],
        },
        {
          provide: AccountData,
          useFactory: (db: SqlDatabase, audit: AuditLog) =>
            new AccountData(db, audit, accountDataConfigFromEnv()),
          inject: [SqlDatabase, AuditLog],
        },
        { provide: AbuseLimiter, useFactory: () => new AbuseLimiter() },
        {
          provide: WorkspaceStore,
          useFactory: (db: SqlDatabase, cfg: PlatformConfig, beta: BetaAdmission) =>
            new WorkspaceStore(db, cfg.baseDomain, beta),
          inject: [SqlDatabase, PLATFORM_CONFIG, BetaAdmission],
        },
        {
          provide: SessionStore,
          useFactory: (db: SqlDatabase) => new SessionStore(db),
          inject: [SqlDatabase],
        },
        {
          provide: PrincipalStore,
          useFactory: (db: SqlDatabase) => new PrincipalStore(db),
          inject: [SqlDatabase],
        },
        {
          provide: CredentialStore,
          useFactory: (db: SqlDatabase, ring: Keyring) => new CredentialStore(db, ring),
          inject: [SqlDatabase, KEYRING],
        },
        {
          provide: AuditLog,
          useFactory: (db: SqlDatabase) => new AuditLog(db),
          inject: [SqlDatabase],
        },
        {
          provide: AuditOutbox,
          useFactory: (db: SqlDatabase) => new AuditOutbox(db),
          inject: [SqlDatabase],
        },
        {
          provide: FlowCatalog,
          useFactory: (db: SqlDatabase) => new FlowCatalog(db),
          inject: [SqlDatabase],
        },
        {
          provide: FlowKeys,
          useFactory: (db: SqlDatabase, audit: AuditLog, catalog: FlowCatalog) =>
            new FlowKeys(db, audit, catalog),
          inject: [SqlDatabase, AuditLog, FlowCatalog],
        },
        {
          provide: QuotaAdmission,
          useFactory: (db: SqlDatabase, audit: AuditLog) => new QuotaAdmission(db, audit),
          inject: [SqlDatabase, AuditLog],
        },
        {
          provide: JobQueue,
          useFactory: (db: SqlDatabase, audit: AuditLog) => new JobQueue(db, audit),
          inject: [SqlDatabase, AuditLog],
        },
        {
          provide: AuthService,
          useFactory: (
            db: SqlDatabase,
            workspaces: WorkspaceStore,
            sessions: SessionStore,
            provider: IdentityProvider,
            cfg: PlatformConfig,
          ) =>
            new AuthService({ db, workspaces, sessions, identityProvider: provider, config: cfg }),
          inject: [SqlDatabase, WorkspaceStore, SessionStore, IDENTITY_PROVIDER, PLATFORM_CONFIG],
        },
        {
          provide: Ingress,
          useFactory: (
            workspaces: WorkspaceStore,
            sessions: SessionStore,
            principals: PrincipalStore,
            cfg: PlatformConfig,
          ) => new Ingress(workspaces, sessions, principals, cfg.baseDomain, cfg.trustProxy),
          inject: [WorkspaceStore, SessionStore, PrincipalStore, PLATFORM_CONFIG],
        },
        RequestContext,
        {
          provide: PlatformIngressMiddleware,
          useFactory: (ingress: Ingress, context: RequestContext) =>
            new PlatformIngressMiddleware(ingress, context),
          inject: [Ingress, RequestContext],
        },
        TenantGuard,
        OperatorGuard,
        ApexGuard,
        PrincipalGuard,
        PlatformAdminGuard,
        { provide: APP_FILTER, useClass: PlatformErrorFilter },
      ],
      controllers: [
        PlatformController,
        AuthController,
        CredentialsController,
        BetaController,
        AccountDataController,
      ],
      exports: [
        PLATFORM_CONFIG,
        SqlDatabase,
        WorkspaceStore,
        SessionStore,
        PrincipalStore,
        CredentialStore,
        AuthService,
        Ingress,
        RequestContext,
        PlatformIngressMiddleware,
        AuditLog,
        AuditOutbox,
        FlowCatalog,
        FlowKeys,
        QuotaAdmission,
        JobQueue,
        BetaAdmission,
        AccountData,
        AbuseLimiter,
        TenantGuard,
        OperatorGuard,
      ],
    };
  }
}
