import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { AttendanceService } from '../attendance/attendance.service.js';
import { AGENCY_REQUIRED, parseAgencyCode, type LoginResult } from '@fa/shared';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { SessionUser } from './dto/session-user.response.js';
import { normalizeEmail } from './email.js';
import { MAX_SAME_EMAIL_HOLDERS } from './login-identity.js';
import { LoginThrottle } from './login-throttle.js';
import {
  PASSWORD_CHANGED_ELSEWHERE,
  SAME_PASSWORD,
  WRONG_CURRENT_PASSWORD,
  hashPassword,
  verifyPassword,
} from './password.js';
import { sessionTtlSeconds } from './session.js';
import {
  MfaService,
  WRONG_CODE,
  WrongMfaCodeError,
} from './mfa/mfa.service.js';
import { OnLeaveException, OutsideShiftException } from './shift.js';
import { assertMayUse } from './login-gate.js';

/** The fields of a session user. Never add `passwordHash` here. */
const SESSION_USER_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  reportsToId: true,
  agencyId: true,
  platformAdmin: true,
  recordScope: true,
  branch: true,
} as const;

/** Read with the session user to apply the shift window (D-028); not part of `SessionUser`. */
const SHIFT_SELECT = { shiftStartMinute: true, shiftEndMinute: true } as const;

const BAD_LOGIN = 'Email or password is incorrect.';

/**
 * `typ` is only on vendor tokens (T-701); a staff token never has it. `ver` is only on a token
 * issued after the user changed their own password (T-787, D-122): it is `passwordChangedAt`.
 */
type JwtPayload = { sub: string; sid?: unknown; typ?: unknown; ver?: number };

/**
 * The token claims for a user: `ver` only once the user has changed their password, and `sid`,
 * the id of the device's `user_sessions` row (T-867, D-174). `sid` is a handle, never a grant:
 * role, owner and team are still read from the database on every request.
 */
function claimsFor(
  id: string,
  passwordChangedAt: Date | null,
  sid: string,
): JwtPayload {
  return passwordChangedAt
    ? { sub: id, sid, ver: passwordChangedAt.getTime() }
    : { sub: id, sid };
}

/** The most the sign-in device's User-Agent is kept to, in characters. */
const USER_AGENT_MAX = 255;
/** The longest typed email a login record keeps; longer is cut. */
const RECORD_EMAIL_MAX = 254;
/** A session's `lastSeenAt` moves at most this often, so a busy page does not write on every request. */
const LAST_SEEN_STEP_MS = 5 * 60 * 1000;

/** Who and where a sign-in came from, read from the request. */
export type ClientInfo = { ip: string; userAgent: string };

/** A password that was right for an account with a second factor: the proof to finish the sign-in with (T-866). */
export type MfaChallenge = { challenge: string; enrolmentRequired: boolean };

/** A sign-in that is complete, or one waiting for its second factor. */
export type LoginOutcome = { user: SessionUser; token: string } | MfaChallenge;

/** The row a sign-in is finished from. */
type SignInRow = SessionUser & {
  shiftStartMinute: number | null;
  shiftEndMinute: number | null;
  passwordChangedAt: Date | null;
};

const EXPIRED_CHALLENGE = 'Your sign-in expired. Please sign in again.';

/** A signed-in request's user and the device session its token names. */
export type Authenticated = { user: SessionUser; sessionId: string };

@Injectable()
export class AuthService {
  /** Verified when the email is unknown, so a wrong email takes as long as a wrong password. */
  private readonly dummyHash = hashPassword(randomUUID());
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly throttle: LoginThrottle,
    private readonly attendance: AttendanceService,
    private readonly config: ConfigService,
    private readonly mfa: MfaService,
  ) {}

  /**
   * Checks the credentials of an active user and returns the user and a signed session token.
   * A locked email or IP gets a 429 before the password is checked, even a correct one (T-108).
   * The right password outside the user's shift gets a 403 `OUTSIDE_SHIFT` with the shift times
   * (T-106, D-028). It is checked after the password, so the shift never shows for a wrong one.
   * A successful sign-in writes the day's check-in once (T-818, D-156), opens a device session
   * (`sid`, T-867, D-174) and every attempt that reaches the password check leaves a login
   * record (D-175); a throttled one does not.
   */
  async login(
    email: string,
    password: string,
    client: ClientInfo,
    agency?: string | null,
  ): Promise<LoginOutcome> {
    const key = normalizeEmail(email);
    const ip = client.ip;
    const attempt = this.throttle.reserve(key, ip);
    try {
      // An email is unique per agency (T-1502, D-800), so more than one person can hold it.
      const agencyNumber = agency ? parseAgencyCode(agency) : null;
      const candidates = await this.prisma.user.findMany({
        where: {
          email: key,
          archivedAt: null,
          ...(agencyNumber !== null
            ? { agency: { code: agencyNumber } }
            : agency
              ? { id: { in: [] } }
              : {}),
        },
        orderBy: { createdAt: 'asc' },
        take: MAX_SAME_EMAIL_HOLDERS,
        select: {
          ...SESSION_USER_SELECT,
          ...SHIFT_SELECT,
          passwordHash: true,
          passwordChangedAt: true,
          mfaEnabledAt: true,
          agency: { select: { code: true, name: true } },
        },
      });
      // Always the same number of hash checks (dummy hashes fill the gaps), so the time does not
      // tell how many agencies hold the email. A typed agency names at most one person.
      const slots = agency ? 1 : MAX_SAME_EMAIL_HOLDERS;
      const dummy = await this.dummyHash;
      const results = await Promise.all(
        Array.from({ length: slots }, (_, i) =>
          verifyPassword(candidates[i]?.passwordHash ?? dummy, password),
        ),
      );
      const matches = candidates.filter((_, i) => results[i]);
      if (matches.length === 0) {
        attempt.fail();
        // With several holders no one agency is the target: no person, like an unknown email.
        await this.record(
          candidates.length === 1 ? candidates[0].id : null,
          key,
          'WRONG_PASSWORD',
          client,
        );
        throw new UnauthorizedException(BAD_LOGIN);
      }
      if (matches.length > 1) {
        // The password was right, so this is not a failure: nothing is counted (the slot is freed
        // in `finally`). The body names no agency; the person enters the code they already know.
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          code: AGENCY_REQUIRED,
          message:
            'This email is used in more than one agency. Enter your agency code and sign in again.',
        });
      }
      const {
        passwordHash,
        passwordChangedAt,
        shiftStartMinute,
        shiftEndMinute,
        mfaEnabledAt,
        agency: _agency,
        ...user
      } = matches[0];
      attempt.succeed();
      // A second factor is asked for after the password and before the shift and the session (T-866, D-327).
      const step = this.mfa.stepFor(user.role, mfaEnabledAt);
      if (step !== 'NONE') {
        return {
          challenge: await this.mfa.challenge(user.id, passwordChangedAt),
          enrolmentRequired: step === 'ENROL',
        };
      }
      return await this.finishSignIn(
        { ...user, shiftStartMinute, shiftEndMinute, passwordChangedAt },
        key,
        client,
      );
    } finally {
      attempt.release();
    }
  }

  /**
   * The rest of a sign-in once every factor has passed: the shift window (D-028), the device
   * session and its login record, the day's check-in and the signed token.
   */
  private async finishSignIn(
    row: SignInRow,
    email: string,
    client: ClientInfo,
  ): Promise<{ user: SessionUser; token: string }> {
    const { shiftStartMinute, shiftEndMinute, passwordChangedAt, ...user } =
      row;
    const now = new Date();
    let windowId: string | null;
    try {
      windowId = await assertMayUse(
        this.prisma,
        { id: user.id, role: user.role, shiftStartMinute, shiftEndMinute },
        now,
      );
    } catch (error) {
      if (error instanceof OutsideShiftException) {
        await this.record(user.id, email, 'OUTSIDE_SHIFT', client);
      } else if (error instanceof OnLeaveException) {
        await this.record(user.id, email, 'ON_LEAVE', client);
      }
      throw error;
    }
    const sid = randomUUID();
    await this.prisma.userSession.create({
      data: {
        id: sid,
        userId: user.id,
        ip: client.ip,
        userAgent: client.userAgent.slice(0, USER_AGENT_MAX),
        expiresAt: new Date(
          now.getTime() + sessionTtlSeconds(this.config) * 1000,
        ),
        lastSeenAt: now,
      },
    });
    await this.record(user.id, email, 'SUCCESS', client);
    // The first sign-in a window let through outside the shift is an audit row (T-2044, D-2163); later ones are not.
    if (windowId) {
      await this.prisma.loginWindow.updateMany({
        where: { id: windowId, firstUsedAt: null },
        data: { firstUsedAt: now },
      });
    }
    // Signing in marks the person present for their business day (T-818, D-156).
    await this.attendance.autoCheckIn(user, now);
    const payload = claimsFor(user.id, passwordChangedAt, sid);
    return { user, token: await this.jwt.signAsync(payload) };
  }

  /** The user a challenge names, read fresh; 401 when the challenge or the user is gone. */
  private async challengeUser(
    challenge: string,
  ): Promise<{ row: SignInRow; mfaEnabledAt: Date | null }> {
    const named = await this.mfa.userOfChallenge(challenge);
    const found = named
      ? await this.prisma.user.findFirst({
          where: { id: named.userId, archivedAt: null },
          select: {
            ...SESSION_USER_SELECT,
            ...SHIFT_SELECT,
            passwordChangedAt: true,
            mfaEnabledAt: true,
          },
        })
      : null;
    // A password change since the challenge was made ends it, like a session token (T-787).
    if (!found || named?.ver !== found.passwordChangedAt?.getTime()) {
      throw new UnauthorizedException(EXPIRED_CHALLENGE);
    }
    const { mfaEnabledAt, ...row } = found;
    return { row, mfaEnabledAt };
  }

  /**
   * The second step of a sign-in: the challenge from `login` and an authenticator or recovery
   * code. Code attempts have their own throttle key per email, so signing in again with the
   * password never resets them. A wrong code leaves a `WRONG_CODE` login record.
   */
  async verifyMfa(
    challenge: string,
    code: string,
    client: ClientInfo,
  ): Promise<{ user: SessionUser; token: string }> {
    const { row, mfaEnabledAt } = await this.challengeUser(challenge);
    if (!mfaEnabledAt) throw new UnauthorizedException(EXPIRED_CHALLENGE);
    const email = normalizeEmail(row.email);
    try {
      await this.mfa.checkCode(row, code, client.ip);
    } catch (error) {
      if (error instanceof WrongMfaCodeError) {
        await this.record(row.id, email, 'WRONG_CODE', client);
        throw new UnauthorizedException(WRONG_CODE);
      }
      throw error;
    }
    return this.finishSignIn(row, email, client);
  }

  /** The secret and link a person who must enrol scans during sign-in (409 when already enrolled). */
  async startMfaEnrolment(
    challenge: string,
    ip: string,
  ): Promise<{ secret: string; otpauthUrl: string }> {
    const { row } = await this.challengeUser(challenge);
    return this.mfa.beginChallengeEnrolment(row, ip);
  }

  /** Confirms the first code of a required enrolment, turns the factor on and finishes the sign-in. */
  async confirmMfaEnrolment(
    challenge: string,
    code: string,
    client: ClientInfo,
  ): Promise<{ user: SessionUser; token: string; recoveryCodes: string[] }> {
    const { row } = await this.challengeUser(challenge);
    const email = normalizeEmail(row.email);
    const attempt = this.throttle.reserve(
      this.mfa.throttleKey(email),
      client.ip,
    );
    try {
      const recoveryCodes = await this.mfa.confirmEnrolment(row.id, code);
      if (!recoveryCodes) {
        attempt.fail();
        await this.record(row.id, email, 'WRONG_CODE', client);
        throw new UnauthorizedException(WRONG_CODE);
      }
      attempt.succeed();
      const session = await this.finishSignIn(row, email, client);
      return { ...session, recoveryCodes };
    } finally {
      attempt.release();
    }
  }

  /**
   * The user and device session a session token belongs to, read fresh from the database, or
   * `null` when the token is invalid or expired, its device session was signed out or ended, or
   * the user no longer exists or is archived. Outside the user's shift it throws
   * `OutsideShiftException` (403, D-028), so an open session stops working when the shift ends
   * and works again when it starts. The shift is read fresh, like the role.
   *
   * A token carrying `ver` (or none) must match the user's `passwordChangedAt`, so a password
   * change ends every earlier token (T-787, D-122). A token must also name a live
   * `user_sessions` row of that user in `sid` (T-867, D-174): signing a device out revokes the
   * row, which ends that token at once.
   *
   * A `passive` request (a route marked `@PassiveRequest()`, a timer's poll) does not move
   * `lastSeenAt`, so an open tab never makes a device look active.
   *
   * With `allowOutsideShift` (a route marked `@AllowOutsideShift()`) only the shift check is
   * skipped; the token, the archived check and the fresh role stay.
   */
  async authenticate(
    token: string,
    {
      allowOutsideShift = false,
      passive = false,
    }: { allowOutsideShift?: boolean; passive?: boolean } = {},
  ): Promise<Authenticated | null> {
    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(token);
    } catch {
      return null;
    }
    if (typeof payload.sub !== 'string') return null;
    if (typeof payload.sid !== 'string') return null;
    // A vendor session token (T-701, D-040) is not a staff one, whatever id it carries.
    if (payload.typ !== undefined) return null;
    const now = new Date();
    const found = await this.prisma.user.findFirst({
      where: { id: payload.sub, archivedAt: null },
      select: {
        ...SESSION_USER_SELECT,
        ...SHIFT_SELECT,
        passwordChangedAt: true,
        sessions: {
          where: { id: payload.sid, revokedAt: null, expiresAt: { gt: now } },
          select: { id: true, lastSeenAt: true },
        },
      },
    });
    if (!found) return null;
    const {
      shiftStartMinute,
      shiftEndMinute,
      passwordChangedAt,
      sessions,
      ...user
    } = found;
    if (payload.ver !== passwordChangedAt?.getTime()) {
      return null;
    }
    const [session] = sessions;
    if (!session) return null;
    if (!allowOutsideShift) {
      await assertMayUse(
        this.prisma,
        { id: user.id, role: user.role, shiftStartMinute, shiftEndMinute },
        now,
      );
    }
    if (
      !passive &&
      now.getTime() - session.lastSeenAt.getTime() >= LAST_SEEN_STEP_MS
    ) {
      await this.prisma.userSession.updateMany({
        where: { id: session.id, lastSeenAt: { lt: session.lastSeenAt } },
        data: { lastSeenAt: now },
      });
    }
    return { user, sessionId: session.id };
  }

  /** Ends the device session a token names. A bad or foreign token changes nothing: sign out never fails. */
  async endSession(token: string): Promise<void> {
    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(token);
    } catch {
      return;
    }
    if (
      typeof payload.sid !== 'string' ||
      typeof payload.sub !== 'string' ||
      payload.typ !== undefined
    ) {
      return;
    }
    const now = new Date();
    const { count } = await this.prisma.userSession.updateMany({
      where: { id: payload.sid, userId: payload.sub, revokedAt: null },
      data: { revokedAt: now },
    });
    // Signing out is the check-out (T-2043, D-2160), only for the sign-out that ended a live session.
    if (count > 0) await this.attendance.closeOnSignOut(payload.sub, now);
  }

  /** Appends one login record (D-175). The typed email is cut so a huge one cannot bloat the table. */
  private async record(
    userId: string | null,
    email: string,
    result: LoginResult,
    client: ClientInfo,
  ): Promise<void> {
    try {
      await this.prisma.loginRecord.create({
        data: {
          userId,
          email: email.slice(0, RECORD_EMAIL_MAX),
          result,
          ip: client.ip,
          userAgent: client.userAgent.slice(0, USER_AGENT_MAX),
        },
      });
    } catch (error) {
      // The record is an audit trail, not part of the answer: a failed write never changes it.
      this.logger.error(
        `Login record not written: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
    }
  }

  /**
   * A signed-in user changes their own password (T-787, D-122). The current password is checked
   * first and counts against the sign-in throttle under the user's email, so a stolen session
   * cannot guess it; a right one clears that counter like a sign-in. The write sets
   * `passwordChangedAt`, which ends every other session (`userFromToken`); the caller gets a
   * fresh token for the same device session, which stays signed in; the user's other device
   * sessions are revoked in the same transaction so the devices list matches (T-867, D-174).
   */
  async changePassword(
    user: SessionUser,
    sessionId: string,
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
        const changedAt = new Date();
        [updated] = await this.prisma.$transaction([
          this.prisma.user.update({
            where: { id: login.id, passwordHash: login.passwordHash },
            data: {
              passwordHash: await hashPassword(newPassword),
              passwordChangedAt: changedAt,
            },
            select: { id: true, passwordChangedAt: true },
          }),
          this.prisma.userSession.updateMany({
            where: {
              userId: login.id,
              id: { not: sessionId },
              revokedAt: null,
            },
            data: { revokedAt: changedAt },
          }),
          // The fresh token lives a full lifetime from now; its row must too.
          this.prisma.userSession.updateMany({
            where: { userId: login.id, id: sessionId },
            data: {
              expiresAt: new Date(
                changedAt.getTime() + sessionTtlSeconds(this.config) * 1000,
              ),
            },
          }),
        ]);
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
        claimsFor(updated.id, updated.passwordChangedAt, sessionId),
      );
    } finally {
      attempt.release();
    }
  }
}
