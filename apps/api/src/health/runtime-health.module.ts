import { Module } from '@nestjs/common';
import { Telemetry } from '../platform/telemetry';
import { ReadinessService } from './runtime-health';
import { RuntimeHealthController } from './runtime-health.controller';

@Module({
  controllers: [RuntimeHealthController],
  providers: [
    // The probe list is an optional constructor argument, so build it explicitly.
    {
      provide: ReadinessService,
      useFactory: (telemetry: Telemetry) => new ReadinessService(telemetry),
      inject: [Telemetry],
    },
  ],
})
export class RuntimeHealthModule {}
