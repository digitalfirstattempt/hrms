import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AttendanceService } from '../attendance/attendance.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { SessionUser } from './dto/session-user.response.js';
import { normalizeEmail } from './email.js';
import { LoginThrottle } from './login-throttle.js';
import {
  PASSWORD_CHANGED_ELSEWHERE,
  SAME_PASSWORD,
  WRONG_CURRENT_PASSWORD,
  hashPassword,
  verifyPassword,
} from './password.js';
import { assertWithinShift } from './shift.js';

/** The fields of a session user. Never add `passwordHash` here. */
const SESSION_USER_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  reportsToId: true,
} as const;

/** Read with the session user to apply the shift window (D-028); not part of `SessionUser`. */
const SHIFT_SELECT = { shiftStartMinute: true, shiftEndMinute: true } as const;

const BAD_LOGIN = 'Email or password is incorrect.';

/**
 * `typ` is only on vendor tokens (T-701); a staff token never has it. `ver` is only on a token
 * issued after the user changed their own password (T-787, D-122): it is `passwordChangedAt`.
 */
type JwtPayload = { sub: string; typ?: unknown; ver?: number };

/** The token claims for a user: `ver` only once the user has changed their password. */
function claimsFor(id: string, passwordChangedAt: Date | null): JwtPayload {
  return passwordChangedAt
    ? { sub: id, ver: passwordChangedAt.getTime() }
    : { sub: id };
}

@Injectable()
export class AuthService {
  /** Verified when the email is unknown, so a wrong email takes as long as a wrong password. */
  private readonly dummyHash = hashPassword(randomUUID());

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly throttle: LoginThrottle,
    private readonly attendance: AttendanceService,
  ) {}

  /**
   * Checks the credentials of an active user and returns the user and a signed session token.
   * A locked email or IP gets a 429 before the password is checked, even a correct one (T-108).
   * The right password outside the user's shift gets a 403 `OUTSIDE_SHIFT` with the shift times
   * (T-106, D-028). It is checked after the password, so the shift never shows for a wrong one.
   * A successful sign-in writes the day's check-in once (T-818, D-156).
   */
  async login(
    email: string,
    password: string,
    ip: string,
  ): Promise<{ user: SessionUser; token: string }> {
    const key = normalizeEmail(email);
    const attempt = this.throttle.reserve(key, ip);
    try {
      const found = await this.prisma.user.findFirst({
        where: { email: key, archivedAt: null },
        select: {
          ...SESSION_USER_SELECT,
          ...SHIFT_SELECT,
          passwordHash: true,
          passwordChangedAt: true,
        },
      });
      if (!found) {
        await verifyPassword(await this.dummyHash, password);
        attempt.fail();
        throw new UnauthorizedException(BAD_LOGIN);
      }
      const {
        passwordHash,
        passwordChangedAt,
        shiftStartMinute,
        shiftEndMinute,
        ...user
      } = found;
      if (!(await verifyPassword(passwordHash, password))) {
        attempt.fail();
        throw new UnauthorizedException(BAD_LOGIN);
      }
      attempt.succeed();
      const now = new Date();
      assertWithinShift(
        { role: user.role, shiftStartMinute, shiftEndMinute },
        now,
      );
      // Signing in marks the person present for their business day (T-818, D-156).
      await this.attendance.autoCheckIn(user, now);
      const payload = claimsFor(user.id, passwordChangedAt);
      return { user, token: await this.jwt.signAsync(payload) };
    } finally {
      attempt.release();
    }
  }

  /**
   * The user a session token belongs to, read fresh from the database, or `null` when the token
   * is invalid or expired, or the user no longer exists or is archived. Outside the user's shift
   * it throws `OutsideShiftException` (403, D-028), so an open session stops working when the
   * shift ends and works again when it starts. The shift is read fresh, like the role.
   *
   * A token carrying `ver` (or none) must match the user's `passwordChangedAt`, so a password
   * change ends every earlier token (T-787, D-122).
   *
   * With `allowOutsideShift` (a route marked `@AllowOutsideShift()`) only the shift check is
   * skipped; the token, the archived check and the fresh role stay.
   */
  async userFromToken(
    token: string,
    { allowOutsideShift = false }: { allowOutsideShift?: boolean } = {},
  ): Promise<SessionUser | null> {
    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(token);
    } catch {
      return null;
    }
    if (typeof payload.sub !== 'string') return null;
    // A vendor session token (T-701, D-040) is not a staff one, whatever id it carries.
    if (payload.typ !== undefined) return null;
    const found = await this.prisma.user.findFirst({
      where: { id: payload.sub, archivedAt: null },
      select: {
        ...SESSION_USER_SELECT,
        ...SHIFT_SELECT,
        passwordChangedAt: true,
      },
    });
    if (!found) return null;
    const { shiftStartMinute, shiftEndMinute, passwordChangedAt, ...user } =
      found;
    if (payload.ver !== passwordChangedAt?.getTime()) {
      return null;
    }
    if (!allowOutsideShift) {
      assertWithinShift(
        { role: user.role, shiftStartMinute, shiftEndMinute },
        new Date(),
      );
    }
    return user;
  }

  /**
   * A signed-in user changes their own password (T-787, D-122). The current password is checked
   * first and counts against the sign-in throttle under the user's email, so a stolen session
   * cannot guess it; a right one clears that counter like a sign-in. The write sets
   * `passwordChangedAt`, which ends every other session (`userFromToken`); the caller gets a
   * fresh token so the device that changed it stays signed in.
   */
  async changePassword(
    user: SessionUser,
    currentPassword: string,
    newPassword: string,
    ip: string,
  ): Promise<string> {
    const attempt = this.throttle.reserve(normalizeEmail(user.email), ip);
    try {
      const login = await this.prisma.user.findFirst({
        where: { id: user.id, archivedAt: null },
        select: { id: true, passwordHash: true },
      });
      if (!login) throw new UnauthorizedException('Please sign in.');
      if (!(await verifyPassword(login.passwordHash, currentPassword))) {
        attempt.fail();
        throw new BadRequestException(WRONG_CURRENT_PASSWORD);
      }
      attempt.succeed();
      if (currentPassword === newPassword) {
        throw new BadRequestException(SAME_PASSWORD);
      }
      let updated: { id: string; passwordChangedAt: Date | null };
      try {
        // Guarded by the hash just verified: a change made in between is a 409, never overwritten.
        updated = await this.prisma.user.update({
          where: { id: login.id, passwordHash: login.passwordHash },
          data: {
            passwordHash: await hashPassword(newPassword),
            passwordChangedAt: new Date(),
          },
          select: { id: true, passwordChangedAt: true },
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2025'
        ) {
          throw new ConflictException(PASSWORD_CHANGED_ELSEWHERE);
        }
        throw error;
      }
      return await this.jwt.signAsync(
        claimsFor(updated.id, updated.passwordChangedAt),
      );
    } finally {
      attempt.release();
    }
  }
}
