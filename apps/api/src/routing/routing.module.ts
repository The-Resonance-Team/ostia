import { McpAccessController } from '../mcp-access/mcp-access.controller';
import { Flows } from '../flows/flows';
import { FlowPolicy } from '../flows/flow-policy';
import { ResourceRuns } from '../flows/resource-runs';
import { FlowsController } from '../flows/flows.controller';
import { AccessKeysController } from '../access-keys/access-keys.controller';
import { AccessKeyStore } from '../access-keys/access-key-store';
import { KeyLifecycle } from '../access-keys/key-lifecycle';
import { KeyIssuanceScope } from '../access-keys/key-issuance-scope';
import { R2Access } from '../access-keys/r2-access';
import { Module } from '@nestjs/common';
import { HttpClient, HttpClientModule } from '@nestjs/http-client';
import { CredentialAdapters } from '../credentials/credential-adapters';
import { CredentialChecks } from '../credentials/credential-checks';
import { CredentialAdaptersModule } from '../credentials/credential-adapters.module';
import { RedactionService } from '../credentials/redaction.service';
import {
  NotificationAdapters,
  NOTIFICATION_ADAPTERS,
} from '../notifications/notification-adapters';
import { CloudflareEmailNotificationAdapter } from '../notifications/cloudflare-email.adapter';
import { OciOnsNotificationAdapter } from '../notifications/oci-ons.adapter';
import { ResendNotificationAdapter } from '../notifications/resend.adapter';
import type { NotificationAdapter } from '../notifications/notification';
import { ProviderAllowances } from '../quotas/provider-allowances';
import { CollectorsModule } from '../quotas/collectors/collectors.module';
import { ControlRecords } from '../operations/control-records';
import { QuotaCounter } from '../quotas/quota-counter';
import { QuotaReportService } from '../quotas/quota-report';
import {
  QuotaTracker,
  QUOTA_ACCOUNT_DIRECTORY,
  QUOTA_USAGE_SOURCES,
} from '../quotas/quota-tracker';
import { ConfigQuotaSource } from '../quotas/quota-config';
import { QuotasController } from '../quotas/quotas.controller';
import { FreeAllowanceGuard } from '../quotas/free-allowance.guard';
import { capabilityAdapters } from '../providers/capability-adapters.provider';
import {
  CAPABILITY_ADAPTERS,
  CapabilityAdapterRegistry,
} from '../providers/capability-adapter-registry';
import { ProvidersModule } from '../providers/providers.module';
import { isActiveProviderName, type ProviderName } from '../providers/provider';
import { OperationsController } from '../operations/operations.controller';
import { QuotaSampler } from '../operations/quota-sampler';
import { Observations } from '../operations/observations';
import { dataFile } from '../data-dir';
import { getHostedState, HostedDecisions, HostedRoutingPin } from '../hosted-state';
import { DecisionLog, DECISION_LOG } from './decision-log';
import { Router } from './router';
import { RoutingController } from './routing.controller';
import { RoutingPin } from './routing-pin';

@Module({
  imports: [
    HttpClientModule.register({ timeout: 10_000 }),
    CredentialAdaptersModule,
    CollectorsModule,
    ProvidersModule,
  ],
  controllers: [
    RoutingController,
    QuotasController,
    OperationsController,
    AccessKeysController,
    McpAccessController,
    FlowsController,
  ],
  providers: [
    ControlRecords,
    CredentialChecks,
    Flows,
    { provide: FlowPolicy, useFactory: () => new FlowPolicy() },
    ResourceRuns,
    ProviderAllowances,
    AccessKeyStore,
    KeyIssuanceScope,
    KeyLifecycle,
    R2Access,
    {
      provide: QuotaCounter,
      useFactory: () => new QuotaCounter(dataFile('quota-counter.json')),
    },
    {
      provide: QUOTA_USAGE_SOURCES,
      useFactory: () => [new ConfigQuotaSource()],
    },
    {
      provide: QUOTA_ACCOUNT_DIRECTORY,
      inject: [CredentialAdapters],
      useFactory: (credentials: CredentialAdapters) => (provider: ProviderName) =>
        isActiveProviderName(provider) ? credentials.accounts(provider) : [],
    },
    QuotaTracker,
    Observations,
    QuotaSampler,
    QuotaReportService,
    FreeAllowanceGuard,
    {
      provide: NOTIFICATION_ADAPTERS,
      inject: [CredentialAdapters, HttpClient],
      useFactory: (credentials: CredentialAdapters, http: HttpClient) =>
        [
          new CloudflareEmailNotificationAdapter(credentials, http),
          new OciOnsNotificationAdapter(credentials, http),
          new ResendNotificationAdapter(credentials, http),
        ].filter(({ provider }) => isActiveProviderName(provider)),
    },
    NotificationAdapters,
    {
      provide: CAPABILITY_ADAPTERS,
      inject: [CredentialAdapters, NOTIFICATION_ADAPTERS],
      useFactory: (credentials: CredentialAdapters, notifications: NotificationAdapter[]) =>
        capabilityAdapters(credentials, notifications).filter(({ provider }) =>
          isActiveProviderName(provider),
        ),
    },
    CapabilityAdapterRegistry,
    RedactionService,
    {
      provide: DECISION_LOG,
      inject: [RedactionService],
      useFactory: (redaction: RedactionService) => {
        const state = getHostedState();
        return state
          ? new HostedDecisions(state, redaction)
          : new DecisionLog(dataFile('decisions.sqlite'), redaction);
      },
    },
    {
      provide: DecisionLog,
      inject: [DECISION_LOG],
      useFactory: (log: DecisionLog | HostedDecisions) => log,
    },
    {
      provide: RoutingPin,
      useFactory: () => {
        const state = getHostedState();
        return state ? new HostedRoutingPin(state) : new RoutingPin(dataFile('routing-pin.json'));
      },
    },
    Router,
  ],
  exports: [
    QuotaCounter,
    QuotaTracker,
    Observations,
    QuotaReportService,
    Router,
    DecisionLog,
    RoutingPin,
    CapabilityAdapterRegistry,
    RedactionService,
  ],
})
export class RoutingModule {}
