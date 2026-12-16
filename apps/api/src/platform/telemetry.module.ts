import { Global, Module } from '@nestjs/common';
import { Telemetry } from './telemetry';

@Global()
@Module({
  // A factory keeps Nest from reading the options object as an injectable.
  providers: [{ provide: Telemetry, useFactory: () => new Telemetry() }],
  exports: [Telemetry],
})
export class TelemetryModule {}
