import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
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
import { CurrentUser } from './current-user.decorator.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { TooManyLoginAttemptsException } from './login-throttle.js';
import { SessionUser } from './dto/session-user.response.js';
import { Public } from './public.decorator.js';
import {
  SESSION_COOKIE,
  sessionCookieName,
  sessionCookieOptions,
  sessionTtlSeconds,
} from './session.js';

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
  ): Promise<SessionUser> {
    let session: Awaited<ReturnType<AuthService['login']>>;
    try {
      // `req.ip` follows `trust proxy` (TRUST_PROXY_HOPS, set in main.ts).
      session = await this.auth.login(body.email, body.password, req.ip ?? '');
    } catch (err) {
      if (err instanceof TooManyLoginAttemptsException) {
        res.setHeader('Retry-After', String(err.retryAfterSeconds));
      }
      throw err;
    }
    const { user, token } = session;
    res.cookie(sessionCookieName(this.config, SESSION_COOKIE), token, {
      ...sessionCookieOptions(this.config),
      maxAge: sessionTtlSeconds(this.config) * 1000,
    });
    return user;
  }

  /** Clears the session cookie. Public, so an expired session can still sign out. */
  @Public()
  @Post('logout')
  @HttpCode(204)
  @ApiNoContentResponse()
  logout(@Res({ passthrough: true }) res: Response): void {
    res.clearCookie(
      sessionCookieName(this.config, SESSION_COOKIE),
      sessionCookieOptions(this.config),
    );
  }

  @Get('me')
  @ApiOkResponse({ type: SessionUser })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  @ApiForbiddenResponse({ description: OUTSIDE_SHIFT_DOC })
  me(@CurrentUser() user: SessionUser): SessionUser {
    return user;
  }

  /**
   * The signed-in user changes their own password (T-787). Every other open session ends; this
   * response sets a fresh cookie so the caller stays signed in.
   */
  @Post('password')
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
    @Body() body: ChangePasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    try {
      const token = await this.auth.changePassword(
        user,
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
