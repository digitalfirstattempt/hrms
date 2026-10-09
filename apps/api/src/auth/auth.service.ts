import { randomUUID } from 'node:crypto';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service.js';
import type { SessionUser } from './dto/session-user.response.js';
import { normalizeEmail } from './email.js';
import { LoginThrottle } from './login-throttle.js';
import { hashPassword, verifyPassword } from './password.js';

/** The fields of a session user. Never add `passwordHash` here. */
const SESSION_USER_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  reportsToId: true,
} as const;

const BAD_LOGIN = 'Email or password is incorrect.';

type JwtPayload = { sub: string };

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
   */
  async login(
    email: string,
    password: string,
    ip: string,
  ): Promise<{ user: SessionUser; token: string }> {
    const key = normalizeEmail(email);
    this.throttle.assertAllowed(key, ip);
    const found = await this.prisma.user.findFirst({
      where: { email: key, archivedAt: null },
      select: { ...SESSION_USER_SELECT, passwordHash: true },
    });
    if (!found) {
      await verifyPassword(await this.dummyHash, password);
      this.throttle.recordFailure(key, ip);
      throw new UnauthorizedException(BAD_LOGIN);
    }
    const { passwordHash, ...user } = found;
    if (!(await verifyPassword(passwordHash, password))) {
      this.throttle.recordFailure(key, ip);
      throw new UnauthorizedException(BAD_LOGIN);
    }
    this.throttle.recordSuccess(key);
    const payload: JwtPayload = { sub: user.id };
    return { user, token: await this.jwt.signAsync(payload) };
  }

  /**
   * The user a session token belongs to, read fresh from the database, or `null` when the token
   * is invalid or expired, or the user no longer exists or is archived.
   */
  async userFromToken(token: string): Promise<SessionUser | null> {
    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(token);
    } catch {
      return null;
    }
    if (typeof payload.sub !== 'string') return null;
    return this.prisma.user.findFirst({
      where: { id: payload.sub, archivedAt: null },
      select: SESSION_USER_SELECT,
    });
  }
}
