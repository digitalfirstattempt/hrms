import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { normalizeEmail } from './email.js';
import { LoginThrottle } from './login-throttle.js';
import {
  PASSWORD_CHANGED_ELSEWHERE,
  SAME_PASSWORD,
  WRONG_CURRENT_PASSWORD,
  hashPassword,
  verifyPassword,
} from './password.js';
import { VENDOR_TOKEN_TYPE, type VendorSession } from './vendor-session.js';

/** The vendor must be active and not archived for its login to work (T-701, D-040). */
const ACTIVE_VENDOR = { archivedAt: null, status: 'ACTIVE' } as const;

const VENDOR_LOGIN_SELECT = {
  id: true,
  email: true,
  isMain: true,
  updatedAt: true,
  vendor: {
    select: {
      id: true,
      agencyId: true,
      code: true,
      name: true,
      contactName: true,
      ownerId: true,
      verificationStatus: true,
      agency: { select: { name: true } },
    },
  },
} as const;

const BAD_LOGIN = 'Email or password is incorrect.';

/** `typ` marks the token as a vendor one; `ver` is the login's `updatedAt`, so a password reset ends it. */
type VendorJwtPayload = { sub: string; typ: string; ver: number };

type LoginRow = {
  id: string;
  email: string;
  isMain: boolean;
  vendor: Omit<VendorSession, 'email' | 'userId' | 'isMain' | 'agencyName'> & {
    agency: { name: string };
  };
};

function toSession(row: LoginRow): VendorSession {
  const { agency, ...vendor } = row.vendor;
  return {
    ...vendor,
    agencyName: agency.name,
    email: row.email,
    userId: row.id,
    isMain: row.isMain,
  };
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
        where: {
          email: normalizeEmail(email),
          disabledAt: null,
          vendor: ACTIVE_VENDOR,
        },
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
   * A vendor changes its own password (T-706, D-080). The current password is checked first and
   * counts against the sign-in throttle, so a stolen session cannot guess it. The write changes
   * the login's `updatedAt`, which ends every open session (`vendorFromToken`), this one too; the
   * caller gets a fresh token so the vendor who changed it stays signed in.
   */
  async changePassword(
    vendor: VendorSession,
    currentPassword: string,
    newPassword: string,
    ip: string,
  ): Promise<string> {
    const attempt = this.throttle.reserve(`vendor:${vendor.email}`, ip);
    try {
      const login = await this.prisma.vendorUser.findUnique({
        where: { email: vendor.email },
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
      let updated: { id: string; updatedAt: Date };
      try {
        // Guarded by the hash just verified: a change made in between is a 409, never overwritten.
        updated = await this.prisma.vendorUser.update({
          where: { id: login.id, passwordHash: login.passwordHash },
          data: { passwordHash: await hashPassword(newPassword) },
          select: { id: true, updatedAt: true },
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
      const payload: VendorJwtPayload = {
        sub: updated.id,
        typ: VENDOR_TOKEN_TYPE,
        ver: updated.updatedAt.getTime(),
      };
      return await this.jwt.signAsync(payload);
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
      where: { id: payload.sub, disabledAt: null, vendor: ACTIVE_VENDOR },
      select: VENDOR_LOGIN_SELECT,
    });
    if (!found || found.updatedAt.getTime() !== payload.ver) return null;
    return toSession(found);
  }
}
