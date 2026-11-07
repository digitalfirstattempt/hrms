import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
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
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AuthService } from '../auth.service.js';
import { CurrentUser } from '../current-user.decorator.js';
import {
  SessionUser,
  publicSessionUser,
} from '../dto/session-user.response.js';
import { TooManyLoginAttemptsException } from '../login-throttle.js';
import { Public } from '../public.decorator.js';
import { Roles } from '../roles.decorator.js';
import {
  SESSION_COOKIE,
  sessionCookieName,
  sessionCookieOptions,
  sessionTtlSeconds,
} from '../session.js';
import {
  MfaChallengeDto,
  MfaCodeDto,
  MfaDisableDto,
  MfaEnrolResponse,
  MfaRecoveryCodesResponse,
  MfaResetDto,
  MfaSetupResponse,
  MfaStatusResponse,
  MfaVerifyDto,
} from './dto/mfa.dto.js';
import { MfaService } from './mfa.service.js';

const THROTTLED_DOC =
  'Too many wrong codes for this email or IP. `Retry-After` gives the wait in seconds.';

/**
 * Two-step verification (T-866, F-133, D-327 to D-329). The sign-in steps are public (they
 * carry the challenge of a right password, not a session); everything else is the signed-in
 * person's own, apart from the Owner's reset.
 */
@Controller('auth/mfa')
export class MfaController {
  constructor(
    private readonly mfa: MfaService,
    private readonly auth: AuthService,
    private readonly config: ConfigService,
  ) {}

  private setSession(res: Response, token: string): void {
    res.cookie(sessionCookieName(this.config, SESSION_COOKIE), token, {
      ...sessionCookieOptions(this.config),
      maxAge: sessionTtlSeconds(this.config) * 1000,
    });
  }

  /** Runs `work`; a 429 from the throttle gets its `Retry-After` header before it is rethrown. */
  private async throttled<T>(
    res: Response,
    work: () => Promise<T>,
  ): Promise<T> {
    try {
      return await work();
    } catch (err) {
      if (err instanceof TooManyLoginAttemptsException) {
        res.setHeader('Retry-After', String(err.retryAfterSeconds));
      }
      throw err;
    }
  }

  /** Second step of a sign-in: the challenge and a code. Sets the session cookie. */
  @Public()
  @Post('verify')
  @HttpCode(200)
  @ApiOkResponse({ type: SessionUser })
  @ApiUnauthorizedResponse({
    description: 'The code is wrong, or the sign-in expired.',
  })
  @ApiTooManyRequestsResponse({ description: THROTTLED_DOC })
  async verify(
    @Body() body: MfaVerifyDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SessionUser> {
    const { user, token } = await this.throttled(res, () =>
      this.auth.verifyMfa(body.challenge, body.code, clientOf(req)),
    );
    this.setSession(res, token);
    return publicSessionUser(user);
  }

  /** A person who must enrol gets their secret during sign-in. */
  @Public()
  @Post('enrol/start')
  @HttpCode(200)
  @ApiOkResponse({ type: MfaSetupResponse })
  @ApiUnauthorizedResponse({ description: 'The sign-in expired.' })
  @ApiConflictResponse({
    description:
      'Already enrolled, or a setup code was shown less than a minute ago.',
  })
  @ApiTooManyRequestsResponse({ description: THROTTLED_DOC })
  startEnrol(
    @Body() body: MfaChallengeDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MfaSetupResponse> {
    return this.throttled(res, () =>
      this.auth.startMfaEnrolment(body.challenge, req.ip ?? ''),
    );
  }

  /** The first code of a required enrolment: turns it on, finishes the sign-in, shows the recovery codes once. */
  @Public()
  @Post('enrol/confirm')
  @HttpCode(200)
  @ApiOkResponse({ type: MfaEnrolResponse })
  @ApiUnauthorizedResponse({
    description: 'The code is wrong, or the sign-in expired.',
  })
  @ApiConflictResponse({ description: 'Already enrolled.' })
  @ApiTooManyRequestsResponse({ description: THROTTLED_DOC })
  async confirmEnrol(
    @Body() body: MfaVerifyDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MfaEnrolResponse> {
    const { user, token, recoveryCodes } = await this.throttled(res, () =>
      this.auth.confirmMfaEnrolment(body.challenge, body.code, clientOf(req)),
    );
    this.setSession(res, token);
    return { user: publicSessionUser(user), recoveryCodes };
  }

  @Get()
  @ApiOkResponse({ type: MfaStatusResponse })
  status(@CurrentUser() user: SessionUser): Promise<MfaStatusResponse> {
    return this.mfa.status(user);
  }

  /** Starts (or restarts) the signed-in person's own setup. */
  @Post('setup')
  @HttpCode(200)
  @ApiOkResponse({ type: MfaSetupResponse })
  @ApiConflictResponse({ description: 'Already turned on.' })
  setup(@CurrentUser() user: SessionUser): Promise<MfaSetupResponse> {
    return this.mfa.beginEnrolment(user);
  }

  @Post('enable')
  @HttpCode(200)
  @ApiOkResponse({ type: MfaRecoveryCodesResponse })
  @ApiBadRequestResponse({ description: 'Wrong code, or no setup started.' })
  @ApiConflictResponse({ description: 'Already turned on.' })
  @ApiTooManyRequestsResponse({ description: THROTTLED_DOC })
  async enable(
    @CurrentUser() user: SessionUser,
    @Body() body: MfaCodeDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MfaRecoveryCodesResponse> {
    const recoveryCodes = await this.throttled(res, () =>
      this.mfa.enableOwn(user, body.code, req.ip ?? ''),
    );
    return { recoveryCodes };
  }

  @Post('recovery-codes')
  @HttpCode(200)
  @ApiOkResponse({ type: MfaRecoveryCodesResponse })
  @ApiBadRequestResponse({ description: 'Wrong code.' })
  @ApiTooManyRequestsResponse({ description: THROTTLED_DOC })
  async renew(
    @CurrentUser() user: SessionUser,
    @Body() body: MfaCodeDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MfaRecoveryCodesResponse> {
    const recoveryCodes = await this.throttled(res, () =>
      this.mfa.renewOwn(user, body.code, req.ip ?? ''),
    );
    return { recoveryCodes };
  }

  @Post('disable')
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ description: 'Wrong password or code.' })
  @ApiForbiddenResponse({ description: 'This role must keep it on.' })
  @ApiTooManyRequestsResponse({ description: THROTTLED_DOC })
  async disable(
    @CurrentUser() user: SessionUser,
    @Body() body: MfaDisableDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.throttled(res, () =>
      this.mfa.disableOwn(user, body.password, body.code, req.ip ?? ''),
    );
  }

  /** The Owner clears someone's second factor and signs their devices out: they enrol again. */
  @Post(':userId/reset')
  @Roles('BOSS')
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiBadRequestResponse({
    description:
      "The Owner cannot reset their own, or the Owner's code is missing or wrong.",
  })
  @ApiNotFoundResponse({ description: 'No such person.' })
  @ApiTooManyRequestsResponse({ description: THROTTLED_DOC })
  async reset(
    @CurrentUser() user: SessionUser,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() body: MfaResetDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    if (userId === user.id) {
      throw new BadRequestException(
        'You cannot reset your own two-step verification here.',
      );
    }
    await this.throttled(res, () =>
      this.mfa.resetAs(user, userId, body.code, req.ip ?? ''),
    );
  }
}

function clientOf(req: Request): { ip: string; userAgent: string } {
  return { ip: req.ip ?? '', userAgent: req.get('user-agent') ?? '' };
}
