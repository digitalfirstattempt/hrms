import { randomUUID } from 'node:crypto';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service.js';
import type { SessionUser } from './dto/session-user.response.js';
import { normalizeEmail } from './email.js';
import { LoginThrottle } from './login-throttle.js';
import { hashPassword, verifyPassword } from './password.js';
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

/** `typ` is only on vendor tokens (T-701); a staff token never has it. */
type JwtPayload = { sub: string; typ?: unknown };

@Injectable()
export class AuthService {
  /** Verified when the email is unknown, so a wrong email takes as long as a wrong password. */
  private readonly dummyHash = hashPassword(randomUUID());

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly throttle: LoginThrottle,
  ) {}

  /**
   * Checks the credentials of an active user and returns the user and a signed session token.
   * A locked email or IP gets a 429 before the password is checked, even a correct one (T-108).
   * The right password outside the user's shift gets a 403 `OUTSIDE_SHIFT` with the shift times
   * (T-106, D-028). It is checked after the password, so the shift never shows for a wrong one.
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
        select: { ...SESSION_USER_SELECT, ...SHIFT_SELECT, passwordHash: true },
      });
      if (!found) {
        await verifyPassword(await this.dummyHash, password);
        attempt.fail();
        throw new UnauthorizedException(BAD_LOGIN);
      }
      const { passwordHash, shiftStartMinute, shiftEndMinute, ...user } = found;
      if (!(await verifyPassword(passwordHash, password))) {
        attempt.fail();
        throw new UnauthorizedException(BAD_LOGIN);
      }
      attempt.succeed();
      assertWithinShift(
        { role: user.role, shiftStartMinute, shiftEndMinute },
        new Date(),
      );
      const payload: JwtPayload = { sub: user.id };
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
      select: { ...SESSION_USER_SELECT, ...SHIFT_SELECT },
    });
    if (!found) return null;
    const { shiftStartMinute, shiftEndMinute, ...user } = found;
    if (!allowOutsideShift) {
      assertWithinShift(
        { role: user.role, shiftStartMinute, shiftEndMinute },
        new Date(),
      );
    }
    return user;
  }
}
