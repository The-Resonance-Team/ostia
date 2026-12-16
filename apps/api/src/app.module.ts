import { Module } from '@nestjs/common';
import { HealthModule } from './health/health.module';
import { RuntimeHealthModule } from './health/runtime-health.module';
import { TelemetryModule } from './platform/telemetry.module';

/**
 * The Wave 1.2 composition root.
 *
 * It wires only the health skeleton. Provider modules, the hosted state and
 * the platform adapters join it from Wave 2 onward.
 */
@Module({
  imports: [TelemetryModule, HealthModule, RuntimeHealthModule],
})
export class AppModule {}
