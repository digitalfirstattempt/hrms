import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { AllowWhenLapsed } from '../subscriptions/agency-access.js';
import { ConfigService } from '@nestjs/config';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service.js';
import { CurrentSessionId, CurrentUser } from './current-user.decorator.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { TooManyLoginAttemptsException } from './login-throttle.js';
import { MfaChallengeResponse } from './mfa/dto/mfa.dto.js';
import { SessionUser, publicSessionUser } from './dto/session-user.response.js';
import { Public } from './public.decorator.js';
import {
  SESSION_COOKIE,
  sessionCookieName,
  sessionCookieOptions,
  sessionTtlSeconds,
} from './session.js';

/** The sign-in's source, recorded with the device session and the login record (T-867). */
function clientInfo(req: Request): { ip: string; userAgent: string } {
  return { ip: req.ip ?? '', userAgent: req.get('user-agent') ?? '' };
}

const OUTSIDE_SHIFT_DOC =
  "Outside the user's shift (D-028): `code` is `OUTSIDE_SHIFT`, `message` gives the shift times. Every signed-in route answers the same way.";

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService,
  ) {}

  /** Sets the session cookie. The token is never in the body, so page scripts cannot read it. */
  @Public()
  @Post('login')
  @HttpCode(200)
  @ApiOkResponse({ type: SessionUser })
  @ApiAcceptedResponse({
    type: MfaChallengeResponse,
    description:
      'The password is right but the account has (or must set up) two-step verification (T-866): no cookie is set; finish with `POST /auth/mfa/verify` or the `enrol` routes.',
  })
  @ApiUnauthorizedResponse({ description: 'Email or password is incorrect.' })
  @ApiForbiddenResponse({ description: OUTSIDE_SHIFT_DOC })
  @ApiTooManyRequestsResponse({
    description:
      'Too many failed sign-ins for this email or IP. `Retry-After` gives the wait in seconds.',
  })
  async login(
    @Body() body: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionUser | MfaChallengeResponse> {
    let session: Awaited<ReturnType<AuthService['login']>>;
    try {
      // `req.ip` follows `trust proxy` (TRUST_PROXY_HOPS, set in main.ts).
      session = await this.auth.login(
        body.email,
        body.password,
        clientInfo(req),
        body.agency,
      );
    } catch (err) {
      if (err instanceof TooManyLoginAttemptsException) {
        res.setHeader('Retry-After', String(err.retryAfterSeconds));
      }
      throw err;
    }
    if (!('token' in session)) {
      res.status(202);
      return { mfaRequired: true, ...session };
    }
    const { user, token } = session;
    res.cookie(sessionCookieName(this.config, SESSION_COOKIE), token, {
      ...sessionCookieOptions(this.config),
      maxAge: sessionTtlSeconds(this.config) * 1000,
    });
    return publicSessionUser(user);
  }

  /**
   * Ends this device's session and clears the cookie. Public, so an expired session can still
   * sign out; a missing or bad cookie only clears.
   */
  @Public()
  @Post('logout')
  @HttpCode(204)
  @ApiNoContentResponse()
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const name = sessionCookieName(this.config, SESSION_COOKIE);
    const token: unknown = req.cookies?.[name];
    try {
      if (typeof token === 'string') await this.auth.endSession(token);
    } finally {
      // The browser forgets the session even when the database could not end it; the error still reaches the caller.
      res.clearCookie(name, sessionCookieOptions(this.config));
    }
  }

  @Get('me')
  @AllowWhenLapsed()
  @ApiOkResponse({ type: SessionUser })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({ description: OUTSIDE_SHIFT_DOC })
  me(@CurrentUser() user: SessionUser): SessionUser {
    return publicSessionUser(user);
  }

  /**
   * The signed-in user changes their own password (T-787). Every other open session ends; this
   * response sets a fresh cookie so the caller stays signed in.
   */
  @Post('password')
  @AllowWhenLapsed()
  @HttpCode(204)
  @ApiNoContentResponse({
    description: 'Password changed; other sessions ended.',
  })
  @ApiBadRequestResponse({
    description:
      'Wrong current password, or the new one is invalid or unchanged.',
  })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({ description: OUTSIDE_SHIFT_DOC })
  @ApiConflictResponse({ description: 'The password was changed meanwhile.' })
  @ApiTooManyRequestsResponse({
    description:
      'Too many wrong current passwords. `Retry-After` gives the wait in seconds.',
  })
  async changePassword(
    @CurrentUser() user: SessionUser,
    @CurrentSessionId() sessionId: string,
    @Body() body: ChangePasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    try {
      const token = await this.auth.changePassword(
        user,
        sessionId,
        body.currentPassword,
        body.newPassword,
        req.ip ?? '',
      );
      res.cookie(sessionCookieName(this.config, SESSION_COOKIE), token, {
        ...sessionCookieOptions(this.config),
        maxAge: sessionTtlSeconds(this.config) * 1000,
      });
    } catch (err) {
      if (err instanceof TooManyLoginAttemptsException) {
        res.setHeader('Retry-After', String(err.retryAfterSeconds));
      }
      throw err;
    }
  }
}
