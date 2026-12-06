import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  MFA_RECOVERY_CODE_COUNT,
  mfaRequiredForRole,
  type MfaEventKind,
  type Role,
} from '@fa/shared';
import {
  decryptField,
  encryptField,
  type KeyRing,
} from '../../employees/identity/identity-crypto.js';
import { fieldKeyRing } from '../../employees/identity/identity-keys.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { normalizeEmail } from '../email.js';
import { LoginThrottle } from '../login-throttle.js';
import {
  WRONG_CURRENT_PASSWORD,
  hashPassword,
  verifyPassword,
} from '../password.js';
import {
  generateRecoveryCode,
  generateSecret,
  normalizeRecoveryCode,
  otpauthUrl,
  verifyTotp,
} from './totp.js';

/** What a person's sign-in needs after the password: nothing, a code, or to enrol first. */
export type MfaStep = 'NONE' | 'VERIFY' | 'ENROL';

/** A code that is wrong, used, or not a code at all. The callers choose the status. */
export class WrongMfaCodeError extends Error {
  constructor() {
    super('That code is not correct.');
    this.name = 'WrongMfaCodeError';
  }
}

export const WRONG_CODE = 'That code is not correct.';
export const ISSUER = 'First Attempt HRMS';
/** How long the proof of a right password lasts while the person fetches a code. */
const CHALLENGE_SECONDS = 5 * 60;
const CHALLENGE_TYPE = 'mfa';
const SECRET_AAD = (userId: string) => `users.mfaSecret.${userId}`;
/** A pending secret handed out during sign-in is not replaced for this long (T-866 review). */
const PENDING_SECRET_HOLD_MS = 60 * 1000;
/** Most pending-secret timestamps kept, so made-up users cannot grow memory without limit. */
const MAX_PENDING_TRACKED = 10_000;

/**
 * Second factor (T-866, F-133, D-327 to D-329): TOTP secret kept AES-256-GCM encrypted under the
 * field key ring, recovery codes kept as argon2id hashes, one login throttle key per email shared
 * by every place a code is checked. Never logs, returns (after enrolment) or stores a secret or a code in the clear.
 */
@Injectable()
export class MfaService {
  private readonly ring: KeyRing;
  private readonly enforce: boolean;
  /** When each person's sign-in enrolment secret was last handed out (in memory, one API instance, like the throttle). */
  private readonly pendingIssuedAt = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly throttle: LoginThrottle,
    config: ConfigService,
  ) {
    this.ring = fieldKeyRing(config);
    this.enforce = config.getOrThrow<string>('MFA_ENFORCE') === 'true';
  }

  /** Whether the privileged roles must enrol (`MFA_ENFORCE`). */
  get enforced(): boolean {
    return this.enforce;
  }

  /** True when this role must have a second factor and enforcement is on. */
  isRequired(role: Role): boolean {
    return this.enforce && mfaRequiredForRole(role);
  }

  /** What sign-in asks for after the password. */
  stepFor(role: Role, enabledAt: Date | null): MfaStep {
    if (enabledAt) return 'VERIFY';
    return this.isRequired(role) ? 'ENROL' : 'NONE';
  }

  /**
   * The key one email's code attempts count under, apart from its password attempts. The email
   * is normalized here, the one place, so a mixed-case spelling shares one lockout.
   */
  throttleKey(email: string): string {
    return `mfa:${normalizeEmail(email)}`;
  }

  /** A short-lived proof of a right password, for the second step only. It is not a session. */
  challenge(userId: string, passwordChangedAt: Date | null): Promise<string> {
    // `ver` as in the session token: a password change ends an outstanding challenge.
    const claims = passwordChangedAt
      ? { sub: userId, typ: CHALLENGE_TYPE, ver: passwordChangedAt.getTime() }
      : { sub: userId, typ: CHALLENGE_TYPE };
    return this.jwt.signAsync(claims, { expiresIn: CHALLENGE_SECONDS });
  }

  /** The user a challenge names and the `ver` it carries, or null when it is bad or expired. */
  async userOfChallenge(
    token: string,
  ): Promise<{ userId: string; ver: number | undefined } | null> {
    try {
      const payload = await this.jwt.verifyAsync<{
        sub?: unknown;
        typ?: unknown;
        ver?: unknown;
      }>(token);
      if (payload.typ !== CHALLENGE_TYPE || typeof payload.sub !== 'string') {
        return null;
      }
      return {
        userId: payload.sub,
        ver: typeof payload.ver === 'number' ? payload.ver : undefined,
      };
    } catch {
      return null;
    }
  }

  /**
   * The secret for a person who must enrol during sign-in. Public, so it takes a slot on the
   * code throttle (reserve/fail/release): a secret handed out less than a minute ago is not
   * replaced (409) and that refusal counts as a failure, so a holder of the password and
   * challenge cannot keep resetting it while the real person scans, and is locked out when they
   * try. A first, allowed call is not counted (the IP counter is not cleared by a good enrolment,
   * so counting it would lock an office enrolling together); the 60-second hold already limits
   * it to one a minute per person.
   */
  async beginChallengeEnrolment(
    user: { id: string; email: string },
    ip: string,
    now = Date.now(),
  ): Promise<{ secret: string; otpauthUrl: string }> {
    const attempt = this.throttle.reserve(this.throttleKey(user.email), ip);
    try {
      const issued = this.pendingIssuedAt.get(user.id);
      if (issued !== undefined && now - issued < PENDING_SECRET_HOLD_MS) {
        attempt.fail();
        throw new ConflictException(
          'A setup code was just shown. Use it, or wait a minute and try again.',
        );
      }
      this.rememberIssued(user.id, now);
      try {
        return await this.beginEnrolment(user);
      } catch (error) {
        this.pendingIssuedAt.delete(user.id);
        throw error;
      }
    } finally {
      attempt.release();
    }
  }

  private rememberIssued(userId: string, now: number): void {
    this.pendingIssuedAt.delete(userId);
    if (this.pendingIssuedAt.size >= MAX_PENDING_TRACKED) {
      for (const [id, at] of this.pendingIssuedAt) {
        if (now - at >= PENDING_SECRET_HOLD_MS) this.pendingIssuedAt.delete(id);
      }
      if (this.pendingIssuedAt.size >= MAX_PENDING_TRACKED) {
        const oldest = this.pendingIssuedAt.keys().next();
        if (!oldest.done) this.pendingIssuedAt.delete(oldest.value);
      }
    }
    this.pendingIssuedAt.set(userId, now);
  }

  /** Makes and keeps a new pending secret. 409 when the person already has a second factor. */
  async beginEnrolment(user: {
    id: string;
    email: string;
  }): Promise<{ secret: string; otpauthUrl: string }> {
    const secret = generateSecret();
    const { count } = await this.prisma.user.updateMany({
      where: { id: user.id, archivedAt: null, mfaEnabledAt: null },
      data: {
        mfaSecretEnc: encryptField(this.ring, secret, SECRET_AAD(user.id)),
        mfaLastStep: null,
      },
    });
    if (count === 0) {
      throw new ConflictException(
        'Two-step verification is already turned on.',
      );
    }
    return { secret, otpauthUrl: otpauthUrl(ISSUER, user.email, secret) };
  }

  /**
   * Turns the second factor on when the code matches the pending secret, and returns the new
   * recovery codes (shown once). Returns null for a wrong code. The throttle is the caller's.
   */
  async confirmEnrolment(
    userId: string,
    code: string,
    now = new Date(),
  ): Promise<string[] | null> {
    const found = await this.prisma.user.findFirst({
      where: { id: userId, archivedAt: null },
      select: { mfaSecretEnc: true, mfaEnabledAt: true },
    });
    if (!found || found.mfaEnabledAt) {
      throw new ConflictException(
        'Two-step verification is already turned on.',
      );
    }
    if (!found.mfaSecretEnc) {
      throw new BadRequestException('Start the setup first.');
    }
    const secret = decryptField(
      this.ring,
      found.mfaSecretEnc,
      SECRET_AAD(userId),
    );
    const step = verifyTotp(secret, code, now, null);
    if (step === null) return null;
    const { plain, hashes } = await this.newRecoveryCodes();
    await this.prisma.$transaction(async (tx) => {
      // Guarded on the secret read, so a second setup in between makes this a 409.
      const { count } = await tx.user.updateMany({
        where: {
          id: userId,
          mfaEnabledAt: null,
          mfaSecretEnc: found.mfaSecretEnc,
        },
        data: { mfaEnabledAt: now, mfaLastStep: step },
      });
      if (count === 0) throw new ConflictException('Try again.');
      await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
      await tx.mfaRecoveryCode.createMany({
        data: hashes.map((codeHash) => ({ userId, codeHash })),
      });
      await tx.mfaEvent.create({
        data: { userId, actorId: userId, kind: 'ENROLLED' },
      });
    });
    return plain;
  }

  /**
   * Checks a code at sign-in or before a sensitive change: an authenticator code or an unused
   * recovery code (which is used up). Counts against the email's code attempts; throws
   * `TooManyLoginAttemptsException` when locked and `WrongMfaCodeError` for a wrong code.
   */
  async checkCode(
    user: { id: string; email: string },
    code: string,
    ip: string,
    now = new Date(),
  ): Promise<'TOTP' | 'RECOVERY'> {
    const attempt = this.throttle.reserve(this.throttleKey(user.email), ip);
    try {
      const kind = await this.verify(user.id, code, now);
      if (!kind) {
        attempt.fail();
        throw new WrongMfaCodeError();
      }
      attempt.succeed();
      return kind;
    } finally {
      attempt.release();
    }
  }

  private async verify(
    userId: string,
    code: string,
    now: Date,
  ): Promise<'TOTP' | 'RECOVERY' | null> {
    const found = await this.prisma.user.findFirst({
      where: { id: userId, archivedAt: null, mfaEnabledAt: { not: null } },
      select: { mfaSecretEnc: true, mfaLastStep: true },
    });
    if (!found?.mfaSecretEnc) return null;
    const trimmed = code.trim();
    if (/^\d{6}$/.test(trimmed)) {
      const secret = decryptField(
        this.ring,
        found.mfaSecretEnc,
        SECRET_AAD(userId),
      );
      const step = verifyTotp(secret, trimmed, now, found.mfaLastStep);
      if (step === null) return null;
      // Guarded on the step read: two requests with one code cannot both pass.
      const { count } = await this.prisma.user.updateMany({
        where: {
          id: userId,
          OR: [{ mfaLastStep: null }, { mfaLastStep: { lt: step } }],
        },
        data: { mfaLastStep: step },
      });
      return count === 1 ? 'TOTP' : null;
    }
    const plain = normalizeRecoveryCode(trimmed);
    if (!plain) return null;
    const rows = await this.prisma.mfaRecoveryCode.findMany({
      where: { userId, usedAt: null },
      select: { id: true, codeHash: true },
    });
    for (const row of rows) {
      if (!(await verifyPassword(row.codeHash, plain))) continue;
      const { count } = await this.prisma.mfaRecoveryCode.updateMany({
        where: { id: row.id, usedAt: null },
        data: { usedAt: now },
      });
      if (count !== 1) return null;
      await this.event(userId, userId, 'RECOVERY_CODE_USED');
      return 'RECOVERY';
    }
    return null;
  }

  /** A signed-in person confirms the setup they started: counted on the email's code attempts. */
  async enableOwn(
    user: { id: string; email: string },
    code: string,
    ip: string,
  ): Promise<string[]> {
    const attempt = this.throttle.reserve(this.throttleKey(user.email), ip);
    try {
      const codes = await this.confirmEnrolment(user.id, code);
      if (!codes) {
        attempt.fail();
        throw new BadRequestException(WRONG_CODE);
      }
      attempt.succeed();
      return codes;
    } finally {
      attempt.release();
    }
  }

  /** New recovery codes for a signed-in person who proves a current code (a recovery code works too, and is used up). */
  async renewOwn(
    user: { id: string; email: string },
    code: string,
    ip: string,
  ): Promise<string[]> {
    await this.checkOwnCode(user, code, ip);
    return this.renewRecoveryCodes(user.id);
  }

  /**
   * A signed-in person turns their second factor off with their password and a current code.
   * A role that must have one (`MFA_ENFORCE` on) cannot. Wrong passwords count with wrong codes.
   */
  async disableOwn(
    user: { id: string; email: string; role: Role },
    password: string,
    code: string,
    ip: string,
  ): Promise<void> {
    if (this.isRequired(user.role)) {
      throw new ForbiddenException(
        'Your role must keep two-step verification on.',
      );
    }
    // Reserved like `checkCode`, so parallel password guesses cannot overshoot the limit. A right
    // password only frees the slot (never `succeed`): it must not clear the code failures.
    const attempt = this.throttle.reserve(this.throttleKey(user.email), ip);
    try {
      if (!(await this.verifyPasswordOf(user.id, password))) {
        attempt.fail();
        throw new BadRequestException(WRONG_CURRENT_PASSWORD);
      }
    } finally {
      attempt.release();
    }
    await this.checkOwnCode(user, code, ip);
    await this.disable(user.id);
  }

  /** `checkCode` for a signed-in request: a wrong code is a 400, not a 401 (the session is fine). */
  private async checkOwnCode(
    user: { id: string; email: string },
    code: string,
    ip: string,
  ): Promise<void> {
    try {
      await this.checkCode(user, code, ip);
    } catch (error) {
      if (error instanceof WrongMfaCodeError) {
        throw new BadRequestException(WRONG_CODE);
      }
      throw error;
    }
  }

  /** The person's own state for Settings. */
  async status(user: { id: string; role: Role }): Promise<{
    enabled: boolean;
    required: boolean;
    recoveryCodesLeft: number;
  }> {
    const found = await this.prisma.user.findFirst({
      where: { id: user.id },
      select: { mfaEnabledAt: true },
    });
    const enabled = Boolean(found?.mfaEnabledAt);
    return {
      enabled,
      required: this.isRequired(user.role),
      recoveryCodesLeft: enabled
        ? await this.prisma.mfaRecoveryCode.count({
            where: { userId: user.id, usedAt: null },
          })
        : 0,
    };
  }

  /** Replaces every recovery code with a new set, shown once. The caller has proved a code. */
  async renewRecoveryCodes(userId: string): Promise<string[]> {
    const { plain, hashes } = await this.newRecoveryCodes();
    await this.prisma.$transaction([
      this.prisma.mfaRecoveryCode.deleteMany({ where: { userId } }),
      this.prisma.mfaRecoveryCode.createMany({
        data: hashes.map((codeHash) => ({ userId, codeHash })),
      }),
      this.prisma.mfaEvent.create({
        data: { userId, actorId: userId, kind: 'RECOVERY_CODES_RENEWED' },
      }),
    ]);
    return plain;
  }

  /** The person turns their own second factor off (the API refuses it for a required role). */
  async disable(userId: string): Promise<void> {
    await this.clear(userId, userId, 'DISABLED');
  }

  /**
   * The Owner clears someone's second factor (lost phone, no recovery codes): their devices are
   * signed out and they enrol again at the next sign-in. 404 for an unknown or archived person.
   */
  async reset(
    userId: string,
    actorId: string,
    agencyId?: string,
  ): Promise<void> {
    await this.assertActive(userId, agencyId);
    await this.clear(userId, actorId, 'RESET', true);
  }

  /**
   * `reset` for a signed-in Owner (step-up, T-866 review): when the Owner has a second factor on,
   * their current code (or an unused recovery code) is required and counts on the throttle; an
   * Owner with none enabled needs no code. 404 for an unknown person comes first, so a typo
   * does not use up a code.
   */
  async resetAs(
    owner: { id: string; email: string; agencyId: string },
    userId: string,
    code: string | undefined,
    ip: string,
  ): Promise<void> {
    // The person must be in the Owner's agency: another agency's person is a 404 (T-1501, D-790).
    await this.assertActive(userId, owner.agencyId);
    const own = await this.prisma.user.findFirst({
      where: { id: owner.id, archivedAt: null },
      select: { mfaEnabledAt: true },
    });
    if (own?.mfaEnabledAt) {
      if (!code) {
        throw new BadRequestException(
          'Enter your current two-step verification code.',
        );
      }
      await this.checkOwnCode(owner, code, ip);
    }
    await this.clear(userId, owner.id, 'RESET', true);
  }

  private async assertActive(userId: string, agencyId?: string): Promise<void> {
    const found = await this.prisma.user.findFirst({
      where: {
        id: userId,
        archivedAt: null,
        ...(agencyId ? { agencyId } : {}),
      },
      select: { id: true },
    });
    if (!found) throw new NotFoundException('Person not found.');
  }

  private async clear(
    userId: string,
    actorId: string,
    kind: MfaEventKind,
    endSessions = false,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { mfaSecretEnc: null, mfaEnabledAt: null, mfaLastStep: null },
      });
      await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
      if (endSessions) {
        await tx.userSession.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      await tx.mfaEvent.create({ data: { userId, actorId, kind } });
    });
  }

  /** Checks the password for a change that needs it. It does not touch the throttle: the caller reserves a slot (`disableOwn` does). */
  async verifyPasswordOf(userId: string, password: string): Promise<boolean> {
    const found = await this.prisma.user.findFirst({
      where: { id: userId, archivedAt: null },
      select: { passwordHash: true },
    });
    return found ? verifyPassword(found.passwordHash, password) : false;
  }

  private async newRecoveryCodes(): Promise<{
    plain: string[];
    hashes: string[];
  }> {
    const plain = Array.from({ length: MFA_RECOVERY_CODE_COUNT }, () =>
      generateRecoveryCode(),
    );
    const hashes = await Promise.all(
      plain.map((code) => hashPassword(code.replace('-', ''))),
    );
    return { plain, hashes };
  }

  private async event(
    userId: string,
    actorId: string | null,
    kind: MfaEventKind,
  ): Promise<void> {
    await this.prisma.mfaEvent.create({ data: { userId, actorId, kind } });
  }
}
