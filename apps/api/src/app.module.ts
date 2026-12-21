import { Module } from '@nestjs/common';
import { AnalyticsModule } from './analytics/analytics.module';
import { HealthModule } from './health/health.module';
import { RuntimeHealthModule } from './health/runtime-health.module';
import { PlatformModule } from './platform/http/platform.module';
import { TelemetryModule } from './platform/telemetry.module';
import { ProvidersModule } from './providers/providers.module';
import { enabledProviderRegistrations } from './providers/registered-providers';
import { ProxyModule } from './proxy/proxy.module';
import { WorkspaceCollectorModule } from './quotas/collectors/workspace-collector.module';
import { RoutingModule } from './routing/routing.module';

/**
 * The Wave 2 composition root.
 *
 * The platform layer (Workspaces, ingress, auth, Credential store) joins the
 * Wave 1.2 health skeleton. Provider modules register here, at the root, and
 * nowhere else: the directory reads those registrations. The analytics read
 * model receives the same registration list as a value, so no feature module
 * imports a Provider module.
 */
@Module({
  imports: [
    TelemetryModule,
    HealthModule,
    RuntimeHealthModule,
    PlatformModule.forRoot(),
    ProvidersModule.forRoot(),
    AnalyticsModule.forRoot({
      providers: enabledProviderRegistrations().map(({ name, capabilities, mode }) => ({
        name,
        capabilities,
        mode,
      })),
    }),
    ProxyModule,
    RoutingModule,
    WorkspaceCollectorModule,
  ],
})
export class AppModule {}
