import {
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { PlatformConfig } from '../platform-config';
import { AuthService } from '../identity/auth-service';
import { ApexGuard, TenantGuard } from '../identity/guards';
import { RequestContext, type RequestContextValue } from '../identity/request-context';
import {
  clearCookie,
  IDENTITY_COOKIE,
  parseCookieHeader,
  serializeCookie,
  SESSION_COOKIE,
} from '../identity/session-token';
import { PLATFORM_CONFIG } from '../platform.tokens';

/**
 * The ADR 0022 flow: sign-in on the apex, callback on the apex, a single-use
 * handoff to one tenant host, and a host-only session cookie set there.
 */
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly context: RequestContext,
    @Inject(PLATFORM_CONFIG) private readonly config: PlatformConfig,
  ) {}

  @Get('sign-in')
  @UseGuards(ApexGuard)
  async signIn(
    @Query('returnTo') returnTo: string | undefined,
    @Query('email') email: string | undefined,
    @Query('invite') invite: string | undefined,
    @Res() response: Response,
  ): Promise<void> {
    const { identityToken, authorizationUrl } = await this.auth.beginSignIn({
      returnTo,
      emailHint: email,
      ...(invite ? { invite } : {}),
    });
    response.setHeader(
      'Set-Cookie',
      serializeCookie(IDENTITY_COOKIE, identityToken, {
        secure: this.config.secureCookies,
        maxAgeSeconds: this.config.identitySessionTtlSeconds,
      }),
    );
    response.redirect(302, authorizationUrl);
  }

  @Get('callback')
  @UseGuards(ApexGuard)
  async callback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const identityToken = parseCookieHeader(request.headers.cookie)[IDENTITY_COOKIE];
    const { redirectUrl } = await this.auth.completeCallback({
      identityToken,
      code,
      state,
    });
    response.setHeader(
      'Set-Cookie',
      clearCookie(IDENTITY_COOKIE, { secure: this.config.secureCookies }),
    );
    response.redirect(302, redirectUrl);
  }

  @Get('handoff')
  @UseGuards(TenantGuard)
  async handoff(@Query('code') code: string | undefined, @Res() response: Response): Promise<void> {
    const current = this.context.current() as Extract<RequestContextValue, { kind: 'tenant' }>;
    const { token, returnPath } = await this.auth.exchangeHandoff({
      code,
      host: current.host,
      workspaceId: current.workspace.id,
    });
    response.setHeader(
      'Set-Cookie',
      serializeCookie(SESSION_COOKIE, token, {
        secure: this.config.secureCookies,
        maxAgeSeconds: this.config.sessionTtlSeconds,
      }),
    );
    response.redirect(302, returnPath);
  }

  @Post('sign-out')
  @HttpCode(204)
  @UseGuards(TenantGuard)
  async signOut(@Req() request: Request, @Res() response: Response): Promise<void> {
    const current = this.context.current() as Extract<RequestContextValue, { kind: 'tenant' }>;
    const token = parseCookieHeader(request.headers.cookie)[SESSION_COOKIE];
    await this.auth.signOut({ token, workspaceId: current.workspace.id });
    response.setHeader(
      'Set-Cookie',
      clearCookie(SESSION_COOKIE, { secure: this.config.secureCookies }),
    );
    response.status(204).end();
  }
}
