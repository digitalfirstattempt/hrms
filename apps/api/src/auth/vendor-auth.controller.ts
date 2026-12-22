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
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AllowWhenLapsed } from '../subscriptions/agency-access.js';
import { VendorPortal, VendorSeatAllowed } from './audience.decorator.js';
import { CurrentVendor } from './current-vendor.decorator.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { VendorSessionResponse } from './dto/vendor-session.response.js';
import { TooManyLoginAttemptsException } from './login-throttle.js';
import { Public } from './public.decorator.js';
import {
  sessionCookieName,
  sessionCookieOptions,
  sessionTtlSeconds,
} from './session.js';
import { VendorAuthService } from './vendor-auth.service.js';
import { VENDOR_SESSION_COOKIE, type VendorSession } from './vendor-session.js';

function toResponse(vendor: VendorSession): VendorSessionResponse {
  const { id, code, name, contactName, email, isMain, agencyName } = vendor;
  return { id, code, name, contactName, email, isMain, agencyName };
}

/**
 * Sign-in for the vendor portal (T-701, D-040). A separate principal and cookie from staff
 * (`/auth/*`): the vendor session is only accepted on `@VendorPortal()` routes.
 */
@Controller('vendor-portal/auth')
@VendorPortal()
@VendorSeatAllowed()
@AllowWhenLapsed()
export class VendorAuthController {
  constructor(
    private readonly auth: VendorAuthService,
    private readonly config: ConfigService,
  ) {}

  /** Sets the vendor session cookie. The token is never in the body. */
  @Public()
  @Post('login')
  @HttpCode(200)
  @ApiOkResponse({ type: VendorSessionResponse })
  @ApiUnauthorizedResponse({ description: 'Email or password is incorrect.' })
  @ApiTooManyRequestsResponse({
    description:
      'Too many failed sign-ins for this email or IP. `Retry-After` gives the wait in seconds.',
  })
  async login(
    @Body() body: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<VendorSessionResponse> {
    let session: Awaited<ReturnType<VendorAuthService['login']>>;
    try {
      session = await this.auth.login(body.email, body.password, req.ip ?? '');
    } catch (err) {
      if (err instanceof TooManyLoginAttemptsException) {
        res.setHeader('Retry-After', String(err.retryAfterSeconds));
      }
      throw err;
    }
    this.setCookie(res, session.token);
    return toResponse(session.vendor);
  }

  private setCookie(res: Response, token: string): void {
    res.cookie(sessionCookieName(this.config, VENDOR_SESSION_COOKIE), token, {
      ...sessionCookieOptions(this.config),
      maxAge: sessionTtlSeconds(this.config) * 1000,
    });
  }

  /**
   * The vendor changes its own password (T-706). Every open session ends, including other
   * devices; this response sets a fresh cookie so the caller stays signed in.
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
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  @ApiConflictResponse({ description: 'The password was changed meanwhile.' })
  @ApiTooManyRequestsResponse({
    description:
      'Too many wrong current passwords. `Retry-After` gives the wait in seconds.',
  })
  async changePassword(
    @CurrentVendor() vendor: VendorSession,
    @Body() body: ChangePasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    try {
      const token = await this.auth.changePassword(
        vendor,
        body.currentPassword,
        body.newPassword,
        req.ip ?? '',
      );
      this.setCookie(res, token);
    } catch (err) {
      if (err instanceof TooManyLoginAttemptsException) {
        res.setHeader('Retry-After', String(err.retryAfterSeconds));
      }
      throw err;
    }
  }

  /** Clears the vendor session cookie. Public, so an expired session can still sign out. */
  @Public()
  @Post('logout')
  @HttpCode(204)
  @ApiNoContentResponse()
  logout(@Res({ passthrough: true }) res: Response): void {
    res.clearCookie(
      sessionCookieName(this.config, VENDOR_SESSION_COOKIE),
      sessionCookieOptions(this.config),
    );
  }

  @Get('me')
  @ApiOkResponse({ type: VendorSessionResponse })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  me(@CurrentVendor() vendor: VendorSession): VendorSessionResponse {
    return toResponse(vendor);
  }
}
