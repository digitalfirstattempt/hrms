import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ALLOW_OUTSIDE_SHIFT } from './allow-outside-shift.decorator.js';
import {
  AUDIENCE_KEY,
  VENDOR_SEAT_ALLOWED_KEY,
  type Audience,
} from './audience.decorator.js';
import { PresenceService } from '../presence/presence.service.js';
import { AuthService } from './auth.service.js';
import type { SessionUser } from './dto/session-user.response.js';
import { PASSIVE_REQUEST } from './passive-request.decorator.js';
import { IS_PUBLIC } from './public.decorator.js';
import { SESSION_COOKIE, sessionCookieName } from './session.js';
import { VendorAuthService } from './vendor-auth.service.js';
import { VENDOR_SESSION_COOKIE, type VendorRequest } from './vendor-session.js';

export type SessionRequest = Request & {
  user: SessionUser;
  /** The `user_sessions` row the token names (T-867, D-174). */
  sessionId: string;
};

/**
 * Global guard (D-007): every route needs a valid session cookie unless it is `@Public()`.
 * Loads the user from the database on each request and puts it on `request.user`.
 *
 * A route marked `@VendorPortal()` (T-701, D-040) is for the vendor principal instead: it reads
 * only the vendor cookie and puts the vendor on `request.vendor`. Every other route reads only
 * the staff cookie, so a vendor session can never reach a staff route, and a staff session never
 * a portal route. The default is staff: a route nobody marks is staff-only.
 *
 * A route marked `@AllowOutsideShift()` skips only the shift window (D-028), so a person can
 * still check out after their shift ended.
 *
 * Every signed-in staff request records the person's last activity for presence (T-798, D-132),
 * except a route marked `@PassiveRequest()` (a timer's poll, not something the person did).
 */
@Injectable()
export class SessionGuard implements CanActivate {
  private readonly staffCookie: string;
  private readonly vendorCookie: string;

  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
    private readonly vendorAuth: VendorAuthService,
    private readonly presence: PresenceService,
    config: ConfigService,
  ) {
    this.staffCookie = sessionCookieName(config, SESSION_COOKIE);
    this.vendorCookie = sessionCookieName(config, VENDOR_SESSION_COOKIE);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) {
      return true;
    }
    const audience = this.reflector.getAllAndOverride<Audience | undefined>(
      AUDIENCE_KEY,
      targets,
    );

    if (audience === 'vendor') {
      const request = context.switchToHttp().getRequest<VendorRequest>();
      const token: unknown = request.cookies?.[this.vendorCookie];
      const vendor =
        typeof token === 'string'
          ? await this.vendorAuth.vendorFromToken(token)
          : null;
      if (!vendor) throw new UnauthorizedException('Please sign in.');
      if (
        !vendor.isMain &&
        this.reflector.getAllAndOverride<boolean | undefined>(
          VENDOR_SEAT_ALLOWED_KEY,
          targets,
        ) !== true
      ) {
        throw new ForbiddenException('Only the main vendor login can do this.');
      }
      request.vendor = vendor;
      return true;
    }

    const request = context.switchToHttp().getRequest<SessionRequest>();
    const token: unknown = request.cookies?.[this.staffCookie];
    const allowOutsideShift =
      this.reflector.getAllAndOverride<boolean | undefined>(
        ALLOW_OUTSIDE_SHIFT,
        targets,
      ) === true;
    const passive =
      this.reflector.getAllAndOverride<boolean | undefined>(
        PASSIVE_REQUEST,
        targets,
      ) === true;
    const session =
      typeof token === 'string'
        ? await this.auth.authenticate(token, { allowOutsideShift, passive })
        : null;
    if (!session) throw new UnauthorizedException('Please sign in.');
    const { user } = session;
    request.user = user;
    request.sessionId = session.sessionId;
    if (!passive) await this.presence.touch(user.id);
    return true;
  }
}
