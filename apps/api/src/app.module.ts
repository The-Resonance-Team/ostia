import { Module } from '@nestjs/common';
import { HealthModule } from './health/health.module';
import { RuntimeHealthModule } from './health/runtime-health.module';
import { PlatformModule } from './platform/http/platform.module';
import { TelemetryModule } from './platform/telemetry.module';

/**
 * The Wave 2 composition root.
 *
 * The platform layer (Workspaces, ingress, auth, Credential store) joins the
 * Wave 1.2 health skeleton. Provider modules keep arriving from Wave 2.2 on.
 */
@Module({
  imports: [TelemetryModule, HealthModule, RuntimeHealthModule, PlatformModule.forRoot()],
})
export class AppModule {}
