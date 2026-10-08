import { Body, Controller, Get, HttpCode, Post, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiNoContentResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { AuthService } from './auth.service.js';
import { CurrentUser } from './current-user.decorator.js';
import { LoginDto } from './dto/login.dto.js';
import { SessionUser } from './dto/session-user.response.js';
import { Public } from './public.decorator.js';
import {
  SESSION_COOKIE,
  sessionCookieOptions,
  sessionTtlSeconds,
} from './session.js';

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
  async login(
    @Body() body: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionUser> {
    const { user, token } = await this.auth.login(body.email, body.password);
    res.cookie(SESSION_COOKIE, token, {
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
    res.clearCookie(SESSION_COOKIE, sessionCookieOptions(this.config));
  }

  @Get('me')
  @ApiOkResponse({ type: SessionUser })
  @ApiUnauthorizedResponse({ description: 'No valid session.' })
  me(@CurrentUser() user: SessionUser): SessionUser {
    return user;
  }
}
