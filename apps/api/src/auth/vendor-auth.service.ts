import { randomUUID } from 'node:crypto';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service.js';
import { normalizeEmail } from './email.js';
import { LoginThrottle } from './login-throttle.js';
import { hashPassword, verifyPassword } from './password.js';
import { VENDOR_TOKEN_TYPE, type VendorSession } from './vendor-session.js';

/** The vendor must be active and not archived for its login to work (T-701, D-040). */
const ACTIVE_VENDOR = { archivedAt: null, status: 'ACTIVE' } as const;

const VENDOR_LOGIN_SELECT = {
  id: true,
  email: true,
  updatedAt: true,
  vendor: {
    select: {
      id: true,
      code: true,
      name: true,
      contactName: true,
      ownerId: true,
    },
  },
} as const;

const BAD_LOGIN = 'Email or password is incorrect.';

/** `typ` marks the token as a vendor one; `ver` is the login's `updatedAt`, so a password reset ends it. */
type VendorJwtPayload = { sub: string; typ: string; ver: number };

type LoginRow = {
  id: string;
  email: string;
  vendor: Omit<VendorSession, 'email'>;
};

function toSession(row: LoginRow): VendorSession {
  return { ...row.vendor, email: row.email };
}

/**
 * Sign-in for the vendor portal (T-701, D-040): a principal of its own (`vendor_users`), never a
 * `User`. The token has `typ: 'vendor'` and goes in its own cookie; the staff `AuthService`
 * refuses it. The shift window (D-028) does not apply. Failed sign-ins share the staff throttle
 * (D-020), under a `vendor:` key so a vendor email and a staff email count apart.
 */
@Injectable()
export class VendorAuthService {
  /** Verified when the email is unknown, so a wrong email takes as long as a wrong password. */
  private readonly dummyHash = hashPassword(randomUUID());

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly throttle: LoginThrottle,
  ) {}

  /** Checks the credentials of an active vendor's login and returns the vendor and a session token. */
  async login(
    email: string,
    password: string,
    ip: string,
  ): Promise<{ vendor: VendorSession; token: string }> {
    const key = `vendor:${normalizeEmail(email)}`;
    const attempt = this.throttle.reserve(key, ip);
    try {
      const found = await this.prisma.vendorUser.findFirst({
        where: { email: normalizeEmail(email), vendor: ACTIVE_VENDOR },
        select: { ...VENDOR_LOGIN_SELECT, passwordHash: true },
      });
      if (!found) {
        await verifyPassword(await this.dummyHash, password);
        attempt.fail();
        throw new UnauthorizedException(BAD_LOGIN);
      }
      const { passwordHash, ...row } = found;
      if (!(await verifyPassword(passwordHash, password))) {
        attempt.fail();
        throw new UnauthorizedException(BAD_LOGIN);
      }
      attempt.succeed();
      const payload: VendorJwtPayload = {
        sub: row.id,
        typ: VENDOR_TOKEN_TYPE,
        ver: row.updatedAt.getTime(),
      };
      return {
        vendor: toSession(row),
        token: await this.jwt.signAsync(payload),
      };
    } finally {
      attempt.release();
    }
  }

  /**
   * The vendor a portal session token belongs to, read fresh from the database, or `null` when
   * the token is not a vendor token, is invalid or expired, was issued before the last password
   * reset, or the vendor is no longer active.
   */
  async vendorFromToken(token: string): Promise<VendorSession | null> {
    let payload: Partial<VendorJwtPayload>;
    try {
      payload = await this.jwt.verifyAsync<Partial<VendorJwtPayload>>(token);
    } catch {
      return null;
    }
    if (payload.typ !== VENDOR_TOKEN_TYPE) return null;
    if (typeof payload.sub !== 'string' || typeof payload.ver !== 'number') {
      return null;
    }
    const found = await this.prisma.vendorUser.findFirst({
      where: { id: payload.sub, vendor: ACTIVE_VENDOR },
      select: VENDOR_LOGIN_SELECT,
    });
    if (!found || found.updatedAt.getTime() !== payload.ver) return null;
    return toSession(found);
  }
}
