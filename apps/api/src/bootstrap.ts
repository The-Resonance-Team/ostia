import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { uiOrigins } from './config';
import { PlatformIngressMiddleware } from './platform/identity/platform-ingress.middleware';
import { requestTelemetry } from './platform/request-telemetry';
import { securityHeaders } from './platform/security-headers';
import { Telemetry } from './platform/telemetry';

/**
 * Builds the HTTP app the same way for main.ts and the integration tests.
 *
 * Three global middlewares: security headers, request telemetry (a request
 * id and one structured log line per request) and the platform ingress, which
 * resolves host, Workspace and principal before any route runs.
 */
export async function createApp(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // The dashboard is a separate origin in development; production serves both
  // behind one tenant host. Credentials ride the host-only session cookie.
  app.enableCors({ origin: uiOrigins(), credentials: true });
  app.disable('x-powered-by');
  app.use(securityHeaders());
  app.use(requestTelemetry(app.get(Telemetry)));
  const ingress = app.get(PlatformIngressMiddleware);
  app.use((request: Request, response: Response, next: NextFunction) => {
    void ingress.use(request, response, next);
  });
  app.enableShutdownHooks();
  return app;
}
