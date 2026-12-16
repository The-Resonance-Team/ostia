import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { requestTelemetry } from './platform/request-telemetry';
import { Telemetry } from './platform/telemetry';

/**
 * Builds the HTTP app the same way for main.ts and the integration tests.
 *
 * The request telemetry is global middleware: every route, including the
 * ported /health, gets a request id and one structured log line.
 */
export async function createApp(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.use(requestTelemetry(app.get(Telemetry)));
  app.enableShutdownHooks();
  return app;
}
