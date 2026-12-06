import {
  BadRequestException,
  ConflictException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { AttendanceService } from '../attendance/attendance.service.js';
import { AuthService } from './auth.service.js';
import {
  Clock,
  LoginThrottle,
  MAX_FAILURES_PER_EMAIL,
  TooManyLoginAttemptsException,
} from './login-throttle.js';
import {
  PASSWORD_CHANGED_ELSEWHERE,
  SAME_PASSWORD,
  WRONG_CURRENT_PASSWORD,
  hashPassword,
  verifyPassword,
} from './password.js';
import { OnLeaveException, OutsideShiftException } from './shift.js';
import { MfaService, WrongMfaCodeError } from './mfa/mfa.service.js';

const deepa = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'RECRUITER' as const,
  reportsToId: null,
};

/** The row the service reads: the session user plus the shift columns. */
const deepaRow = { ...deepa, shiftStartMinute: null, shiftEndMinute: null };

const SID = '0b5e8c1a-7d44-4a39-8f6e-1c2d3e4f5a6b';
/** A live device session row, as `authenticate` reads it with the user. */
const liveSession = () => ({ sessions: [{ id: SID, lastSeenAt: new Date() }] });

/** 12:30 UTC = 18:00 in Asia/Kolkata. */
const SIX_PM_IST = new Date('2026-10-10T12:30:00.000Z');

describe('AuthService', () => {
  const jwt = new JwtService({
    secret: 'unit-test-secret',
    signOptions: { expiresIn: 60 },
  });
  let findFirst: ReturnType<typeof vi.fn>;
  let leaveFindFirst: ReturnType<typeof vi.fn>;
  let update: ReturnType<typeof vi.fn>;
  let service: AuthService;
  let throttle: LoginThrottle;
  let autoCheckIn: ReturnType<typeof vi.fn>;
  let userSessionCreate: ReturnType<typeof vi.fn>;
  let userSessionUpdateMany: ReturnType<typeof vi.fn>;
  let loginRecordCreate: ReturnType<typeof vi.fn>;
  const IP = '203.0.113.7';
  let mfa: {
    stepFor: ReturnType<typeof vi.fn>;
    challenge: ReturnType<typeof vi.fn>;
    userOfChallenge: ReturnType<typeof vi.fn>;
    checkCode: ReturnType<typeof vi.fn>;
    beginChallengeEnrolment: ReturnType<typeof vi.fn>;
    confirmEnrolment: ReturnType<typeof vi.fn>;
    throttleKey: (email: string) => string;
  };
  const signInOutcome = (email: string, password: string, ip: string) =>
    service.login(email, password, { ip, userAgent: 'Test/1.0' });
  const signIn = async (email: string, password: string, ip: string) => {
    const outcome = await signInOutcome(email, password, ip);
    if (!('token' in outcome)) throw new Error('A challenge, not a session.');
    return outcome;
  };
  const userFromToken = async (
    token: string,
    options?: { allowOutsideShift?: boolean },
  ) => (await service.authenticate(token, options))?.user ?? null;

  beforeEach(() => {
    findFirst = vi.fn();
    leaveFindFirst = vi.fn().mockResolvedValue(null);
    update = vi.fn();
    userSessionCreate = vi.fn().mockResolvedValue({});
    userSessionUpdateMany = vi.fn().mockResolvedValue({ count: 0 });
    loginRecordCreate = vi.fn().mockResolvedValue({});
    const prisma = {
      // Login reads every person holding the email (T-1502, D-800); these cases answer with one.
      user: {
        findFirst,
        findMany: vi.fn(async (args: unknown) => {
          const row: unknown = await (
            findFirst as (a: unknown) => Promise<unknown>
          )(args);
          return row ? [row] : [];
        }),
        update,
      },
      userSession: {
        create: userSessionCreate,
        updateMany: userSessionUpdateMany,
      },
      loginRecord: { create: loginRecordCreate },
      loginWindow: { findFirst: vi.fn().mockResolvedValue(null) },
      leaveRequest: { findFirst: leaveFindFirst },
      $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
    } as unknown as PrismaService;
    throttle = new LoginThrottle(new Clock());
    autoCheckIn = vi.fn().mockResolvedValue(undefined);
    mfa = {
      stepFor: vi.fn().mockReturnValue('NONE'),
      challenge: vi.fn().mockResolvedValue('chal'),
      userOfChallenge: vi
        .fn()
        .mockResolvedValue({ userId: deepa.id, ver: undefined }),
      checkCode: vi.fn().mockResolvedValue('TOTP'),
      beginChallengeEnrolment: vi.fn(),
      confirmEnrolment: vi.fn(),
      throttleKey: (email: string) => `mfa:${email}`,
    };
    service = new AuthService(
      prisma,
      jwt,
      throttle,
      { autoCheckIn } as unknown as AttendanceService,
      new ConfigService({ JWT_EXPIRES_IN: '60' }),
      mfa as unknown as MfaService,
    );
  });

  describe('login', () => {
    it("writes the day's check-in after a good sign-in, and not after a wrong password (D-156)", async () => {
      findFirst.mockResolvedValue({
        ...deepaRow,
        passwordHash: await hashPassword('s3cret-pass'),
      });
      await expect(signIn(deepa.email, 'wrong-pass', IP)).rejects.toThrow();
      expect(autoCheckIn).not.toHaveBeenCalled();
      await signIn(deepa.email, 's3cret-pass', IP);
      expect(autoCheckIn).toHaveBeenCalledWith(deepa, expect.any(Date));
    });

    it('returns the user without the hash and a token holding only the user id', async () => {
      findFirst.mockResolvedValue({
        ...deepaRow,
        passwordHash: await hashPassword('s3cret-pass'),
      });

      const { user, token } = await signIn(deepa.email, 's3cret-pass', IP);

      expect(user).toEqual(deepa);
      const { sub, ...rest } =
        await jwt.verifyAsync<Record<string, unknown>>(token);
      expect(sub).toBe(deepa.id);
      expect(Object.keys(rest).sort()).toEqual(['exp', 'iat', 'sid']);
    });

    it('only looks up active users', async () => {
      findFirst.mockResolvedValue(null);
      await expect(signIn(deepa.email, 'x', IP)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { email: deepa.email, archivedAt: null },
        }),
      );
    });

    it('looks up the email trimmed and in lower case', async () => {
      findFirst.mockResolvedValue(null);
      await expect(signIn('Deepa@Example.COM ', 'x', IP)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { email: 'deepa@example.com', archivedAt: null },
        }),
      );
    });

    it('rejects a wrong password with the same message as an unknown email', async () => {
      findFirst.mockResolvedValueOnce({
        ...deepaRow,
        passwordHash: await hashPassword('right'),
      });
      const wrongPassword = signIn(deepa.email, 'wrong', IP);
      await expect(wrongPassword).rejects.toThrow(
        'Email or password is incorrect.',
      );

      findFirst.mockResolvedValueOnce(null);
      const unknownEmail = signIn('nobody@example.com', 'wrong', IP);
      await expect(unknownEmail).rejects.toThrow(
        'Email or password is incorrect.',
      );
    });
  });

  describe('second factor (T-866)', () => {
    const client = { ip: IP, userAgent: 'Test/1.0' };
    const loginRow = async () => ({
      ...deepaRow,
      passwordHash: await hashPassword('s3cret-pass'),
      mfaEnabledAt: new Date(),
    });

    /** What `challengeUser` selects: the sign-in row and the factor, never the hash. */
    const challengeRow = () => ({ ...deepaRow, mfaEnabledAt: new Date() });

    it('answers a right password with a challenge, and no session, when a code is needed', async () => {
      findFirst.mockResolvedValue(await loginRow());
      mfa.stepFor.mockReturnValue('VERIFY');
      await expect(
        signInOutcome(deepa.email, 's3cret-pass', IP),
      ).resolves.toEqual({
        challenge: 'chal',
        enrolmentRequired: false,
      });
      expect(userSessionCreate).not.toHaveBeenCalled();
      expect(autoCheckIn).not.toHaveBeenCalled();
      expect(loginRecordCreate).not.toHaveBeenCalled();
    });

    it('marks a challenge for a person who must enrol', async () => {
      findFirst.mockResolvedValue({
        ...(await loginRow()),
        mfaEnabledAt: null,
      });
      mfa.stepFor.mockReturnValue('ENROL');
      await expect(
        signInOutcome(deepa.email, 's3cret-pass', IP),
      ).resolves.toEqual({
        challenge: 'chal',
        enrolmentRequired: true,
      });
    });

    it('does not ask a wrong password for a code', async () => {
      findFirst.mockResolvedValue(await loginRow());
      mfa.stepFor.mockReturnValue('VERIFY');
      await expect(
        signInOutcome(deepa.email, 'wrong-pass', IP),
      ).rejects.toThrow('Email or password is incorrect.');
      expect(mfa.challenge).not.toHaveBeenCalled();
    });

    it('finishes the sign-in on a right code: session, record, check-in, token without the factor', async () => {
      findFirst.mockResolvedValue(challengeRow());
      const { user, token } = await service.verifyMfa('chal', '123456', client);
      expect(user).toEqual(deepa);
      expect(mfa.checkCode).toHaveBeenCalledWith(
        expect.objectContaining({ id: deepa.id }),
        '123456',
        IP,
      );
      expect(userSessionCreate).toHaveBeenCalledTimes(1);
      expect(loginRecordCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({ result: 'SUCCESS', userId: deepa.id }),
      });
      expect(autoCheckIn).toHaveBeenCalled();
      const claims = await jwt.verifyAsync<Record<string, unknown>>(token);
      expect(Object.keys(claims).sort()).toEqual(['exp', 'iat', 'sid', 'sub']);
    });

    it('answers a wrong code with 401 and a WRONG_CODE record, and makes no session', async () => {
      findFirst.mockResolvedValue(challengeRow());
      mfa.checkCode.mockRejectedValue(new WrongMfaCodeError());
      await expect(service.verifyMfa('chal', '000000', client)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(loginRecordCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({ result: 'WRONG_CODE' }),
      });
      expect(userSessionCreate).not.toHaveBeenCalled();
    });

    it('lets a throttle error through untouched', async () => {
      findFirst.mockResolvedValue(challengeRow());
      const locked = new TooManyLoginAttemptsException(60);
      mfa.checkCode.mockRejectedValue(locked);
      await expect(service.verifyMfa('chal', '000000', client)).rejects.toBe(
        locked,
      );
      expect(loginRecordCreate).not.toHaveBeenCalled();
    });

    it('refuses a bad or expired challenge, an unknown user, and an account with no factor', async () => {
      mfa.userOfChallenge.mockResolvedValueOnce(null);
      await expect(service.verifyMfa('bad', '123456', client)).rejects.toThrow(
        'Your sign-in expired. Please sign in again.',
      );
      mfa.userOfChallenge.mockResolvedValueOnce({
        userId: deepa.id,
        ver: undefined,
      });
      findFirst.mockResolvedValueOnce(null);
      await expect(service.verifyMfa('chal', '123456', client)).rejects.toThrow(
        UnauthorizedException,
      );
      findFirst.mockResolvedValueOnce({
        ...challengeRow(),
        mfaEnabledAt: null,
      });
      await expect(service.verifyMfa('chal', '123456', client)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(mfa.checkCode).not.toHaveBeenCalled();
    });

    it('applies the shift window after the code, with an OUTSIDE_SHIFT record', async () => {
      findFirst.mockResolvedValue({
        ...challengeRow(),
        role: 'MANAGER',
        shiftStartMinute: 0,
        shiftEndMinute: 1,
      });
      vi.useFakeTimers({ now: SIX_PM_IST, toFake: ['Date'] });
      try {
        await expect(
          service.verifyMfa('chal', '123456', client),
        ).rejects.toThrow(OutsideShiftException);
      } finally {
        vi.useRealTimers();
      }
      expect(loginRecordCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({ result: 'OUTSIDE_SHIFT' }),
      });
      expect(userSessionCreate).not.toHaveBeenCalled();
    });

    it('refuses a sign-in on a full day of approved leave, with an ON_LEAVE record', async () => {
      findFirst.mockResolvedValue({ ...challengeRow(), role: 'MANAGER' });
      const day = new Date('2026-10-10T00:00:00.000Z');
      leaveFindFirst.mockResolvedValue({
        startDate: day,
        endDate: day,
        startHalf: false,
        endHalf: false,
      });
      vi.useFakeTimers({ now: SIX_PM_IST, toFake: ['Date'] });
      try {
        await expect(
          service.verifyMfa('chal', '123456', client),
        ).rejects.toThrow(OnLeaveException);
      } finally {
        vi.useRealTimers();
      }
      expect(loginRecordCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({ result: 'ON_LEAVE' }),
      });
      expect(userSessionCreate).not.toHaveBeenCalled();
    });

    it('starts an enrolment for the challenge user', async () => {
      findFirst.mockResolvedValue({
        ...challengeRow(),
        mfaEnabledAt: null,
      });
      mfa.beginChallengeEnrolment.mockResolvedValue({
        secret: 'S',
        otpauthUrl: 'U',
      });
      await expect(service.startMfaEnrolment('chal', IP)).resolves.toEqual({
        secret: 'S',
        otpauthUrl: 'U',
      });
      expect(mfa.beginChallengeEnrolment).toHaveBeenCalledWith(
        expect.objectContaining({ id: deepa.id, email: deepa.email }),
        IP,
      );
    });

    it('ends a challenge made before the last password change, in every step', async () => {
      const changed = new Date('2026-11-05T09:00:00.000Z');
      // A challenge without `ver`, or with an older one, against a user whose password changed since.
      findFirst.mockResolvedValue({
        ...challengeRow(),
        passwordChangedAt: changed,
      });
      await expect(service.verifyMfa('chal', '123456', client)).rejects.toThrow(
        'Your sign-in expired. Please sign in again.',
      );
      mfa.userOfChallenge.mockResolvedValue({
        userId: deepa.id,
        ver: changed.getTime() - 1000,
      });
      await expect(service.startMfaEnrolment('chal', IP)).rejects.toThrow(
        UnauthorizedException,
      );
      await expect(
        service.confirmMfaEnrolment('chal', '123456', client),
      ).rejects.toThrow(UnauthorizedException);
      expect(mfa.checkCode).not.toHaveBeenCalled();
      expect(mfa.beginChallengeEnrolment).not.toHaveBeenCalled();
      // The matching `ver` passes.
      mfa.userOfChallenge.mockResolvedValue({
        userId: deepa.id,
        ver: changed.getTime(),
      });
      await expect(
        service.verifyMfa('chal', '123456', client),
      ).resolves.toHaveProperty('token');
    });

    it('confirms an enrolment: recovery codes with the signed-in session', async () => {
      findFirst.mockResolvedValue({
        ...challengeRow(),
        mfaEnabledAt: null,
      });
      mfa.confirmEnrolment.mockResolvedValue(['AAAAA-BBBBB']);
      const result = await service.confirmMfaEnrolment(
        'chal',
        '123456',
        client,
      );
      expect(result.recoveryCodes).toEqual(['AAAAA-BBBBB']);
      expect(result.user).toEqual(deepa);
      expect(userSessionCreate).toHaveBeenCalledTimes(1);
    });

    it('ends a challenge that carries a ver when the person never changed their password', async () => {
      mfa.userOfChallenge.mockResolvedValue({
        userId: deepa.id,
        ver: 1_700_000_000_000,
      });
      findFirst.mockResolvedValue({
        ...challengeRow(),
        passwordChangedAt: null,
      });
      await expect(service.verifyMfa('chal', '123456', client)).rejects.toThrow(
        'Your sign-in expired. Please sign in again.',
      );
      expect(mfa.checkCode).not.toHaveBeenCalled();
      expect(userSessionCreate).not.toHaveBeenCalled();
    });

    it('refuses an enrolment sign-in outside the shift after the factor is on: no codes, an OUTSIDE_SHIFT record, no session', async () => {
      findFirst.mockResolvedValue({
        ...challengeRow(),
        role: 'MANAGER',
        mfaEnabledAt: null,
        shiftStartMinute: 0,
        shiftEndMinute: 1,
      });
      mfa.confirmEnrolment.mockResolvedValue(['AAAAA-BBBBB']);
      vi.useFakeTimers({ now: SIX_PM_IST, toFake: ['Date'] });
      try {
        await expect(
          service.confirmMfaEnrolment('chal', '123456', client),
        ).rejects.toThrow(OutsideShiftException);
      } finally {
        vi.useRealTimers();
      }
      expect(mfa.confirmEnrolment).toHaveBeenCalledWith(deepa.id, '123456');
      expect(loginRecordCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({ result: 'OUTSIDE_SHIFT' }),
      });
      expect(userSessionCreate).not.toHaveBeenCalled();
      expect(autoCheckIn).not.toHaveBeenCalled();
    });

    it('counts a wrong first code on the code throttle and records it', async () => {
      findFirst.mockResolvedValue({
        ...challengeRow(),
        mfaEnabledAt: null,
      });
      mfa.confirmEnrolment.mockResolvedValue(null);
      for (let i = 0; i < MAX_FAILURES_PER_EMAIL; i++) {
        await expect(
          service.confirmMfaEnrolment('chal', '000000', client),
        ).rejects.toThrow('That code is not correct.');
      }
      await expect(
        service.confirmMfaEnrolment('chal', '000000', client),
      ).rejects.toThrow(TooManyLoginAttemptsException);
      expect(loginRecordCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({ result: 'WRONG_CODE' }),
      });
      expect(userSessionCreate).not.toHaveBeenCalled();
    });
  });

  describe('login records and device sessions (T-867)', () => {
    it('writes a SUCCESS record and a device session holding the ip and user agent', async () => {
      findFirst.mockResolvedValue({
        ...deepaRow,
        passwordHash: await hashPassword('s3cret-pass'),
      });
      const { token } = await signIn(deepa.email, 's3cret-pass', IP);
      const { sid } = await jwt.verifyAsync<{ sid: string }>(token);
      expect(userSessionCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({
          id: sid,
          userId: deepa.id,
          ip: IP,
          userAgent: 'Test/1.0',
        }),
      });
      expect(loginRecordCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: deepa.id,
          result: 'SUCCESS',
          email: deepa.email,
        }),
      });
    });

    it('records a wrong password and an unknown email, and opens no session', async () => {
      findFirst.mockResolvedValueOnce({
        ...deepaRow,
        passwordHash: await hashPassword('right'),
      });
      await expect(signIn(deepa.email, 'wrong', IP)).rejects.toThrow();
      findFirst.mockResolvedValueOnce(null);
      await expect(signIn('nobody@example.com', 'x', IP)).rejects.toThrow();
      expect(loginRecordCreate).toHaveBeenNthCalledWith(1, {
        data: expect.objectContaining({
          userId: deepa.id,
          result: 'WRONG_PASSWORD',
        }),
      });
      expect(loginRecordCreate).toHaveBeenNthCalledWith(2, {
        data: expect.objectContaining({
          userId: null,
          email: 'nobody@example.com',
          result: 'WRONG_PASSWORD',
        }),
      });
      expect(userSessionCreate).not.toHaveBeenCalled();
    });

    it('writes the session and the record before the check-in, and a failed record write does not change the answer', async () => {
      findFirst.mockResolvedValue({
        ...deepaRow,
        passwordHash: await hashPassword('s3cret-pass'),
      });
      loginRecordCreate.mockRejectedValue(new Error('db hiccup'));
      const order: string[] = [];
      userSessionCreate.mockImplementation(() => {
        order.push('session');
        return Promise.resolve({});
      });
      autoCheckIn.mockImplementation(() => {
        order.push('check-in');
        return Promise.resolve();
      });
      await expect(
        signIn(deepa.email, 's3cret-pass', IP),
      ).resolves.toHaveProperty('user', deepa);
      expect(order).toEqual(['session', 'check-in']);
    });

    it('writes no record for a throttled attempt', async () => {
      findFirst.mockResolvedValue(null);
      for (let i = 0; i < MAX_FAILURES_PER_EMAIL; i += 1) {
        await expect(signIn(deepa.email, 'x', IP)).rejects.toThrow(
          UnauthorizedException,
        );
      }
      loginRecordCreate.mockClear();
      await expect(signIn(deepa.email, 'x', IP)).rejects.toThrow(
        TooManyLoginAttemptsException,
      );
      expect(loginRecordCreate).not.toHaveBeenCalled();
    });

    it('endSession revokes only the device session the token names', async () => {
      const token = await jwt.signAsync({ sub: deepa.id, sid: SID });
      await service.endSession(token);
      expect(userSessionUpdateMany).toHaveBeenCalledWith({
        where: { id: SID, userId: deepa.id, revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
      userSessionUpdateMany.mockClear();
      await service.endSession('forged');
      expect(userSessionUpdateMany).not.toHaveBeenCalled();
    });
  });

  describe('shift window (T-106, D-028)', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(SIX_PM_IST);
    });
    afterEach(() => vi.useRealTimers());

    async function withShift(
      start: number,
      end: number,
      role: 'RECRUITER' | 'BOSS' = 'RECRUITER',
    ) {
      findFirst.mockResolvedValue({
        ...deepa,
        role,
        shiftStartMinute: start,
        shiftEndMinute: end,
        passwordHash: await hashPassword('right'),
      });
    }

    it('records an OUTSIDE_SHIFT attempt and opens no session (D-175)', async () => {
      await withShift(600, 1080);
      await expect(signIn(deepa.email, 'right', IP)).rejects.toThrow(
        OutsideShiftException,
      );
      expect(loginRecordCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: deepa.id,
          result: 'OUTSIDE_SHIFT',
        }),
      });
      expect(userSessionCreate).not.toHaveBeenCalled();
    });

    it('refuses the right password after the shift ends, with the shift times', async () => {
      await withShift(600, 1080); // 10:00 to 18:00; 18:00 is outside
      const attempt = signIn(deepa.email, 'right', IP);
      await expect(attempt).rejects.toThrow(OutsideShiftException);
      await expect(signIn(deepa.email, 'right', IP)).rejects.toThrow(
        'You can use the app only during your shift, 10:00 to 18:00 India time.',
      );
    });

    it('signs in inside the shift, including an overnight one', async () => {
      await withShift(1020, 120); // 17:00 to 02:00
      await expect(signIn(deepa.email, 'right', IP)).resolves.toHaveProperty(
        'user',
        deepa,
      );
    });

    it('gives a wrong password the usual 401, so the shift never shows', async () => {
      await withShift(600, 1080);
      await expect(signIn(deepa.email, 'wrong', IP)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('does not count an outside-shift sign-in as a failed login', async () => {
      await withShift(600, 1080);
      const recordFailure = vi.spyOn(throttle, 'recordFailure');
      await expect(signIn(deepa.email, 'right', IP)).rejects.toThrow(
        OutsideShiftException,
      );
      expect(recordFailure).not.toHaveBeenCalled();
    });

    it('never holds the Owner to a shift', async () => {
      await withShift(600, 1080, 'BOSS');
      await expect(signIn(deepa.email, 'right', IP)).resolves.toHaveProperty(
        'user.role',
        'BOSS',
      );
    });

    it('stops an open session outside the shift instead of returning no user', async () => {
      findFirst.mockResolvedValue({
        ...deepa,
        ...liveSession(),
        shiftStartMinute: 600,
        shiftEndMinute: 1080,
      });
      const token = await jwt.signAsync({ sub: deepa.id, sid: SID });
      await expect(userFromToken(token)).rejects.toThrow(OutsideShiftException);
    });

    it('lets a route marked allowOutsideShift through after the shift ended, with a fresh role', async () => {
      findFirst.mockResolvedValue({
        ...deepa,
        ...liveSession(),
        shiftStartMinute: 600,
        shiftEndMinute: 1080,
      });
      const token = await jwt.signAsync({ sub: deepa.id, sid: SID });
      await expect(userFromToken(token)).rejects.toThrow(OutsideShiftException);
      await expect(
        userFromToken(token, { allowOutsideShift: true }),
      ).resolves.toEqual(deepa);
    });

    it('still refuses an archived user and a bad token with allowOutsideShift', async () => {
      findFirst.mockResolvedValue(null);
      const token = await jwt.signAsync({ sub: deepa.id, sid: SID });
      await expect(
        userFromToken(token, { allowOutsideShift: true }),
      ).resolves.toBeNull();
      await expect(
        userFromToken('forged', { allowOutsideShift: true }),
      ).resolves.toBeNull();
    });
  });

  describe('login throttle (T-108)', () => {
    async function withPassword(password: string) {
      findFirst.mockResolvedValue({
        ...deepaRow,
        passwordHash: await hashPassword(password),
      });
    }

    it('counts wrong passwords by the normalized email and the IP', async () => {
      await withPassword('right');
      const recordFailure = vi.spyOn(throttle, 'recordFailure');
      await expect(signIn(' Deepa@Example.com', 'wrong', IP)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(recordFailure).toHaveBeenCalledWith(deepa.email, IP);
    });

    it('counts unknown emails too', async () => {
      findFirst.mockResolvedValue(null);
      const recordFailure = vi.spyOn(throttle, 'recordFailure');
      await expect(signIn('nobody@example.com', 'wrong', IP)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(recordFailure).toHaveBeenCalledWith('nobody@example.com', IP);
    });

    it('a locked email gets a 429 before the database or password check, even with the right password', async () => {
      await withPassword('right');
      for (let i = 0; i < MAX_FAILURES_PER_EMAIL; i++) {
        await expect(signIn(deepa.email, 'wrong', IP)).rejects.toThrow(
          UnauthorizedException,
        );
      }
      findFirst.mockClear();

      await expect(
        signIn(deepa.email.toUpperCase(), 'right', IP),
      ).rejects.toThrow(TooManyLoginAttemptsException);
      expect(findFirst).not.toHaveBeenCalled();
    });

    it('a success resets the email counter', async () => {
      await withPassword('right');
      for (let i = 0; i < MAX_FAILURES_PER_EMAIL - 1; i++) {
        await expect(signIn(deepa.email, 'wrong', IP)).rejects.toThrow(
          UnauthorizedException,
        );
      }
      const recordSuccess = vi.spyOn(throttle, 'recordSuccess');
      await signIn(deepa.email, 'right', IP);
      expect(recordSuccess).toHaveBeenCalledWith(deepa.email);

      await expect(signIn(deepa.email, 'wrong', IP)).rejects.toThrow(
        UnauthorizedException,
      );
    });
  });

  describe('parallel logins (T-709)', () => {
    it('lets at most 5 wrong-password logins for one email reach the database', async () => {
      let release!: (row: unknown) => void;
      const pending = new Promise((resolve) => {
        release = resolve;
      });
      findFirst.mockReturnValue(pending);

      const attempts = Array.from({ length: 20 }, () =>
        signIn(deepa.email, 'wrong', IP).catch((e: unknown) => e),
      );
      expect(findFirst).toHaveBeenCalledTimes(MAX_FAILURES_PER_EMAIL);

      release({
        ...deepaRow,
        passwordHash: await hashPassword('right'),
      });
      const results = await Promise.all(attempts);

      expect(findFirst).toHaveBeenCalledTimes(MAX_FAILURES_PER_EMAIL);
      expect(
        results.filter((r) => r instanceof UnauthorizedException),
      ).toHaveLength(MAX_FAILURES_PER_EMAIL);
      const blocked = results.filter(
        (r) => r instanceof TooManyLoginAttemptsException,
      );
      expect(blocked).toHaveLength(15);
      expect(blocked[0]?.retryAfterSeconds).toBe(1);
      // The 5 real failures locked the email for the whole window.
      expect(() => throttle.assertAllowed(deepa.email, IP)).toThrow(
        TooManyLoginAttemptsException,
      );
    });

    it('frees the reservation when the lookup throws', async () => {
      findFirst.mockRejectedValue(new Error('db down'));
      for (let i = 0; i < MAX_FAILURES_PER_EMAIL + 2; i++) {
        await expect(signIn(deepa.email, 'x', IP)).rejects.toThrow('db down');
      }
      expect(findFirst).toHaveBeenCalledTimes(MAX_FAILURES_PER_EMAIL + 2);
    });
  });

  describe('userFromToken', () => {
    it('loads the user named by a valid token from the database', async () => {
      findFirst.mockResolvedValue({ ...deepaRow, ...liveSession() });
      const token = await jwt.signAsync({ sub: deepa.id, sid: SID });

      await expect(userFromToken(token)).resolves.toEqual(deepa);
      expect(findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: deepa.id, archivedAt: null } }),
      );
    });

    it('returns null for a token without a device session id (D-174)', async () => {
      const token = await jwt.signAsync({ sub: deepa.id });
      await expect(userFromToken(token)).resolves.toBeNull();
      expect(findFirst).not.toHaveBeenCalled();
    });

    it("returns null when the device session was signed out, ended or is not the user's (D-174)", async () => {
      findFirst.mockResolvedValue({ ...deepaRow, sessions: [] });
      const token = await jwt.signAsync({ sub: deepa.id, sid: SID });
      await expect(userFromToken(token)).resolves.toBeNull();
      expect(findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          select: expect.objectContaining({
            sessions: expect.objectContaining({
              where: expect.objectContaining({
                id: SID,
                revokedAt: null,
                expiresAt: { gt: expect.any(Date) },
              }),
            }),
          }),
        }),
      );
    });

    it('moves lastSeenAt forward only when it is 5 minutes old', async () => {
      const token = await jwt.signAsync({ sub: deepa.id, sid: SID });
      findFirst.mockResolvedValue({ ...deepaRow, ...liveSession() });
      await userFromToken(token);
      expect(userSessionUpdateMany).not.toHaveBeenCalled();
      findFirst.mockResolvedValue({
        ...deepaRow,
        sessions: [{ id: SID, lastSeenAt: new Date(Date.now() - 6 * 60_000) }],
      });
      await userFromToken(token);
      expect(userSessionUpdateMany).toHaveBeenCalledTimes(1);
    });

    it('a passive request never moves lastSeenAt', async () => {
      findFirst.mockResolvedValue({
        ...deepaRow,
        sessions: [{ id: SID, lastSeenAt: new Date(Date.now() - 60 * 60_000) }],
      });
      const token = await jwt.signAsync({ sub: deepa.id, sid: SID });
      await expect(
        service.authenticate(token, { passive: true }),
      ).resolves.toMatchObject({
        sessionId: SID,
      });
      expect(userSessionUpdateMany).not.toHaveBeenCalled();
    });

    it('returns null for a token signed with another secret', async () => {
      const forged = await new JwtService({ secret: 'other' }).signAsync({
        sub: deepa.id,
      });
      await expect(userFromToken(forged)).resolves.toBeNull();
      expect(findFirst).not.toHaveBeenCalled();
    });

    it('returns null for an expired token', async () => {
      const expired = await jwt.signAsync(
        { sub: deepa.id, sid: SID },
        { expiresIn: -10 },
      );
      await expect(userFromToken(expired)).resolves.toBeNull();
    });

    it('returns null for a token without a user id', async () => {
      const token = await jwt.signAsync({ role: 'BOSS' });
      await expect(userFromToken(token)).resolves.toBeNull();
      expect(findFirst).not.toHaveBeenCalled();
    });

    it('accepts a token whose ver is the password change time (T-787)', async () => {
      const changed = new Date('2026-10-10T12:30:00.000Z');
      findFirst.mockResolvedValue({
        ...deepaRow,
        ...liveSession(),
        passwordChangedAt: changed,
      });
      const token = await jwt.signAsync({
        sub: deepa.id,
        sid: SID,
        ver: changed.getTime(),
      });
      await expect(userFromToken(token)).resolves.toEqual(deepa);
    });

    it('returns null for a token issued before the password was changed (T-787)', async () => {
      const changed = new Date('2026-10-10T12:30:00.000Z');
      findFirst.mockResolvedValue({
        ...deepaRow,
        ...liveSession(),
        passwordChangedAt: changed,
      });
      const old = await jwt.signAsync({ sub: deepa.id, sid: SID });
      await expect(userFromToken(old)).resolves.toBeNull();
      const older = await jwt.signAsync({
        sub: deepa.id,
        sid: SID,
        ver: changed.getTime() - 1000,
      });
      await expect(userFromToken(older)).resolves.toBeNull();
    });

    it('returns null for a token with a ver when the password was never changed', async () => {
      findFirst.mockResolvedValue({
        ...deepaRow,
        ...liveSession(),
        passwordChangedAt: null,
      });
      const token = await jwt.signAsync({ sub: deepa.id, sid: SID, ver: 1 });
      await expect(userFromToken(token)).resolves.toBeNull();
    });

    it('returns null for a vendor session token, whatever id it carries (T-701)', async () => {
      const token = await jwt.signAsync({
        sub: deepa.id,
        typ: 'vendor',
        ver: 1,
      });
      await expect(userFromToken(token)).resolves.toBeNull();
      expect(findFirst).not.toHaveBeenCalled();
    });
  });

  describe('changePassword (T-787)', () => {
    const LATER = new Date('2026-10-10T12:30:05.000Z');

    it('hashes the new password, guards on the old hash, and returns a token for the new version', async () => {
      const oldHash = await hashPassword('old-password');
      findFirst.mockResolvedValue({ id: deepa.id, passwordHash: oldHash });
      update.mockResolvedValue({ id: deepa.id, passwordChangedAt: LATER });

      const token = await service.changePassword(
        deepa,
        SID,
        'old-password',
        'new-password-1',
        IP,
      );

      const payload = await jwt.verifyAsync<Record<string, unknown>>(token);
      expect(payload).toMatchObject({
        sub: deepa.id,
        sid: SID,
        ver: LATER.getTime(),
      });
      expect(userSessionUpdateMany).toHaveBeenCalledWith({
        where: { userId: deepa.id, id: { not: SID }, revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
      // The kept device's row lives a full lifetime from the change, like its fresh token (60 s here).
      const kept = userSessionUpdateMany.mock.calls
        .map(
          ([arg]) =>
            arg as { where: { id: unknown }; data: { expiresAt?: Date } },
        )
        .find((arg) => arg.where.id === SID);
      const left = kept!.data.expiresAt!.getTime() - Date.now();
      expect(left).toBeGreaterThan(58_000);
      expect(left).toBeLessThanOrEqual(60_000);
      const call = update.mock.calls[0][0] as {
        where: { id: string; passwordHash: string };
        data: { passwordHash: string; passwordChangedAt: Date };
      };
      expect(call.where).toEqual({ id: deepa.id, passwordHash: oldHash });
      expect(call.data.passwordHash).not.toContain('new-password-1');
      await expect(
        verifyPassword(call.data.passwordHash, 'new-password-1'),
      ).resolves.toBe(true);
      expect(call.data.passwordChangedAt).toBeInstanceOf(Date);
    });

    it('refuses a wrong current password and counts it against the sign-in throttle', async () => {
      findFirst.mockResolvedValue({
        id: deepa.id,
        passwordHash: await hashPassword('old-password'),
      });
      for (let i = 0; i < MAX_FAILURES_PER_EMAIL; i += 1) {
        await expect(
          service.changePassword(deepa, SID, 'wrong', 'new-password-1', IP),
        ).rejects.toThrow(WRONG_CURRENT_PASSWORD);
      }
      await expect(
        service.changePassword(
          deepa,
          SID,
          'old-password',
          'new-password-1',
          IP,
        ),
      ).rejects.toThrow(TooManyLoginAttemptsException);
      // The same email is locked for sign-in too: one counter.
      await expect(signIn(deepa.email, 'old-password', IP)).rejects.toThrow(
        TooManyLoginAttemptsException,
      );
      expect(update).not.toHaveBeenCalled();
    });

    it('refuses a new password equal to the current one', async () => {
      findFirst.mockResolvedValue({
        id: deepa.id,
        passwordHash: await hashPassword('old-password'),
      });
      await expect(
        service.changePassword(deepa, SID, 'old-password', 'old-password', IP),
      ).rejects.toThrow(new BadRequestException(SAME_PASSWORD));
      expect(update).not.toHaveBeenCalled();
    });

    it('answers 401 when the user is gone', async () => {
      findFirst.mockResolvedValue(null);
      await expect(
        service.changePassword(
          deepa,
          SID,
          'old-password',
          'new-password-1',
          IP,
        ),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('answers 409 when the password changed between the check and the write', async () => {
      findFirst.mockResolvedValue({
        id: deepa.id,
        passwordHash: await hashPassword('old-password'),
      });
      update.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('gone', {
          code: 'P2025',
          clientVersion: 'test',
        }),
      );
      await expect(
        service.changePassword(
          deepa,
          SID,
          'old-password',
          'new-password-1',
          IP,
        ),
      ).rejects.toThrow(new ConflictException(PASSWORD_CHANGED_ELSEWHERE));
    });
  });
});

describe('AuthService rules', () => {
  const jwt = new JwtService({
    secret: 'unit-test-secret',
    signOptions: { expiresIn: 60 },
  });
  const IP = '203.0.113.7';
  const client = { ip: IP, userAgent: 'Test/1.0' };
  const NOW = new Date('2026-10-10T12:30:00.000Z');
  const SECOND_ID = '2e7d1a90-6b3c-4f58-9d41-7a8b9c0d1e2f';

  async function holder(password: string, over: Record<string, unknown> = {}) {
    return {
      ...deepaRow,
      passwordHash: await hashPassword(password),
      passwordChangedAt: null,
      mfaEnabledAt: null,
      agency: { code: 1, name: 'First Attempt' },
      ...over,
    };
  }

  function build() {
    const userFindMany = vi.fn().mockResolvedValue([]);
    const userFindFirst = vi.fn().mockResolvedValue(null);
    const userUpdate = vi.fn();
    const userSessionCreate = vi.fn().mockResolvedValue({});
    const userSessionUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
    const loginRecordCreate = vi.fn().mockResolvedValue({});
    const loginWindowFindFirst = vi.fn().mockResolvedValue(null);
    const loginWindowUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
    const leaveFindFirst = vi.fn().mockResolvedValue(null);
    const transaction = vi.fn((ops: Promise<unknown>[]) => Promise.all(ops));
    const prisma = {
      user: {
        findMany: userFindMany,
        findFirst: userFindFirst,
        update: userUpdate,
      },
      userSession: {
        create: userSessionCreate,
        updateMany: userSessionUpdateMany,
      },
      loginRecord: { create: loginRecordCreate },
      loginWindow: {
        findFirst: loginWindowFindFirst,
        updateMany: loginWindowUpdateMany,
      },
      leaveRequest: { findFirst: leaveFindFirst },
      $transaction: transaction,
    } as unknown as PrismaService;
    const throttle = new LoginThrottle(new Clock());
    const attendance = {
      autoCheckIn: vi.fn().mockResolvedValue(undefined),
      closeOnSignOut: vi.fn().mockResolvedValue(undefined),
    };
    const mfa = {
      stepFor: vi.fn().mockReturnValue('NONE'),
      challenge: vi.fn().mockResolvedValue('chal'),
    };
    const service = new AuthService(
      prisma,
      jwt,
      throttle,
      attendance as unknown as AttendanceService,
      new ConfigService({ JWT_EXPIRES_IN: '60' }),
      mfa as unknown as MfaService,
    );
    return {
      service,
      throttle,
      attendance,
      mfa,
      userFindMany,
      userFindFirst,
      userUpdate,
      userSessionCreate,
      userSessionUpdateMany,
      loginRecordCreate,
      loginWindowFindFirst,
      loginWindowUpdateMany,
      leaveFindFirst,
      transaction,
    };
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('login by agency code', () => {
    it('filters the lookup to the typed agency, active users only, and bounds the read', async () => {
      const ctx = build();
      ctx.userFindMany.mockResolvedValue([await holder('right')]);
      await ctx.service.login('Deepa@Example.com', 'right', client, 'AGY-0002');
      expect(ctx.userFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            email: 'deepa@example.com',
            archivedAt: null,
            agency: { code: 2 },
          },
          orderBy: { createdAt: 'asc' },
          take: 5,
        }),
      );
    });

    it('matches nobody for a code that cannot be parsed: 401 and a record with no person', async () => {
      const ctx = build();
      ctx.userFindMany.mockResolvedValue([]);
      await expect(
        ctx.service.login(deepa.email, 'x', client, 'garbage'),
      ).rejects.toThrow(
        new UnauthorizedException('Email or password is incorrect.'),
      );
      expect(ctx.userFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            email: deepa.email,
            archivedAt: null,
            id: { in: [] },
          },
        }),
      );
      expect(ctx.loginRecordCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: null,
          result: 'WRONG_PASSWORD',
        }),
      });
    });

    it('treats an empty agency string as no agency: no filter, five holders read, five hash slots', async () => {
      const ctx = build();
      ctx.userFindMany.mockResolvedValue([await holder('right')]);
      await expect(
        ctx.service.login(deepa.email, 'wrong', client, ''),
      ).rejects.toThrow(UnauthorizedException);
      expect(ctx.userFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { email: deepa.email, archivedAt: null },
          orderBy: { createdAt: 'asc' },
          take: 5,
        }),
      );
      expect(ctx.loginRecordCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: deepa.id,
          result: 'WRONG_PASSWORD',
        }),
      });
    });

    it('a typed agency with the right password signs in one person and opens a session', async () => {
      const ctx = build();
      ctx.userFindMany.mockResolvedValue([await holder('right')]);
      const outcome = await ctx.service.login(
        deepa.email,
        'right',
        client,
        'AGY-0002',
      );
      expect(outcome).toHaveProperty('token');
      expect(ctx.userSessionCreate).toHaveBeenCalledTimes(1);
    });

    it('adds no agency filter when none is typed', async () => {
      const ctx = build();
      await expect(ctx.service.login(deepa.email, 'x', client)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(ctx.userFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { email: deepa.email, archivedAt: null },
        }),
      );
    });
  });

  describe('login when several agencies hold the email', () => {
    it('answers 409 AGENCY_REQUIRED when the password fits both, writes no record and counts no failure', async () => {
      const ctx = build();
      ctx.userFindMany.mockResolvedValue([
        await holder('same-pass'),
        await holder('same-pass', { id: SECOND_ID }),
      ]);
      const recordFailure = vi.spyOn(ctx.throttle, 'recordFailure');
      const error = await ctx.service
        .login(deepa.email, 'same-pass', client)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toEqual({
        statusCode: 409,
        error: 'Conflict',
        code: 'AGENCY_REQUIRED',
        message: expect.stringContaining('agency code'),
      });
      expect(ctx.loginRecordCreate).not.toHaveBeenCalled();
      expect(ctx.userSessionCreate).not.toHaveBeenCalled();
      expect(recordFailure).not.toHaveBeenCalled();
    });

    it('signs in the one person whose password fits', async () => {
      const ctx = build();
      ctx.userFindMany.mockResolvedValue([
        await holder('first-pass'),
        await holder('second-pass', { id: SECOND_ID }),
      ]);
      const outcome = await ctx.service.login(
        deepa.email,
        'second-pass',
        client,
      );
      expect(outcome).toHaveProperty('user.id', SECOND_ID);
      expect(ctx.userSessionCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({ userId: SECOND_ID }),
      });
    });

    it('answers 401 for a wrong password, counts the failure and names no person in the record', async () => {
      const ctx = build();
      ctx.userFindMany.mockResolvedValue([
        await holder('first-pass'),
        await holder('second-pass', { id: SECOND_ID }),
      ]);
      const recordFailure = vi.spyOn(ctx.throttle, 'recordFailure');
      await expect(
        ctx.service.login(deepa.email, 'nope', client),
      ).rejects.toThrow(UnauthorizedException);
      expect(recordFailure).toHaveBeenCalledWith(deepa.email, IP);
      expect(ctx.loginRecordCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: null,
          result: 'WRONG_PASSWORD',
        }),
      });
    });

    it('names the person in the record of a wrong password when one person holds the email', async () => {
      const ctx = build();
      ctx.userFindMany.mockResolvedValue([await holder('right')]);
      await expect(
        ctx.service.login(deepa.email, 'wrong', client),
      ).rejects.toThrow(UnauthorizedException);
      expect(ctx.loginRecordCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({ userId: deepa.id }),
      });
    });
  });

  describe('finishing a sign-in', () => {
    it('opens a device session that expires one lifetime from now and cuts a long user agent to 255', async () => {
      const ctx = build();
      ctx.userFindMany.mockResolvedValue([await holder('right')]);
      await ctx.service.login(deepa.email, 'right', {
        ip: IP,
        userAgent: 'U'.repeat(300),
      });
      const data = (
        ctx.userSessionCreate.mock.calls[0][0] as {
          data: { userAgent: string; expiresAt: Date; lastSeenAt: Date };
        }
      ).data;
      expect(data.userAgent).toHaveLength(255);
      expect(data.expiresAt).toEqual(new Date(NOW.getTime() + 60_000));
      expect(data.lastSeenAt).toEqual(NOW);
      const record = (
        ctx.loginRecordCreate.mock.calls[0][0] as {
          data: { userAgent: string };
        }
      ).data;
      expect(record.userAgent).toHaveLength(255);
    });

    it('cuts a typed email of 300 characters to 254 in the record', async () => {
      const ctx = build();
      const long = `${'a'.repeat(290)}@example.com`;
      await expect(ctx.service.login(long, 'x', client)).rejects.toThrow(
        UnauthorizedException,
      );
      const data = (
        ctx.loginRecordCreate.mock.calls[0][0] as { data: { email: string } }
      ).data;
      expect(data.email).toHaveLength(254);
      expect(data.email).toBe(long.slice(0, 254));
    });

    it('checks in after the session exists, with the user and the same instant', async () => {
      const ctx = build();
      ctx.userFindMany.mockResolvedValue([await holder('right')]);
      await ctx.service.login(deepa.email, 'right', client);
      expect(ctx.attendance.autoCheckIn).toHaveBeenCalledWith(deepa, NOW);
    });

    it('stamps the first use of a login window once, through a guarded update', async () => {
      const ctx = build();
      ctx.userFindMany.mockResolvedValue([
        await holder('right', { shiftStartMinute: 600, shiftEndMinute: 1080 }),
      ]);
      ctx.loginWindowFindFirst.mockResolvedValue({ id: 'win-1' });
      await ctx.service.login(deepa.email, 'right', client);
      expect(ctx.loginWindowUpdateMany).toHaveBeenCalledWith({
        where: { id: 'win-1', firstUsedAt: null },
        data: { firstUsedAt: NOW },
      });
    });

    it('stamps no window when none was needed', async () => {
      const ctx = build();
      ctx.userFindMany.mockResolvedValue([await holder('right')]);
      await ctx.service.login(deepa.email, 'right', client);
      expect(ctx.loginWindowUpdateMany).not.toHaveBeenCalled();
    });

    it('records ON_LEAVE for a full day of approved leave and opens no session', async () => {
      const ctx = build();
      ctx.userFindMany.mockResolvedValue([
        await holder('right', { role: 'MANAGER' }),
      ]);
      const day = new Date('2026-10-10T00:00:00.000Z');
      ctx.leaveFindFirst.mockResolvedValue({
        startDate: day,
        endDate: day,
        startHalf: false,
        endHalf: false,
      });
      await expect(
        ctx.service.login(deepa.email, 'right', client),
      ).rejects.toThrow(OnLeaveException);
      expect(ctx.loginRecordCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({ result: 'ON_LEAVE', userId: deepa.id }),
      });
      expect(ctx.userSessionCreate).not.toHaveBeenCalled();
    });

    it('rethrows any other gate error with no login record', async () => {
      const ctx = build();
      ctx.userFindMany.mockResolvedValue([
        await holder('right', { role: 'MANAGER' }),
      ]);
      const boom = new Error('db down');
      ctx.leaveFindFirst.mockRejectedValue(boom);
      await expect(
        ctx.service.login(deepa.email, 'right', client),
      ).rejects.toBe(boom);
      expect(ctx.loginRecordCreate).not.toHaveBeenCalled();
      expect(ctx.userSessionCreate).not.toHaveBeenCalled();
    });

    it('logs only the error name when the login record cannot be written', async () => {
      const ctx = build();
      ctx.userFindMany.mockResolvedValue([await holder('right')]);
      ctx.loginRecordCreate.mockRejectedValue(
        new TypeError('secret deepa@example.com'),
      );
      const logged: string[] = [];
      vi.spyOn(Logger.prototype, 'error').mockImplementation((message) => {
        logged.push(String(message));
      });
      await expect(
        ctx.service.login(deepa.email, 'right', client),
      ).resolves.toHaveProperty('token');
      expect(logged).toEqual(['Login record not written: TypeError']);
    });

    it('signs the challenge for a person with a factor, not a session', async () => {
      const ctx = build();
      const changed = new Date('2026-10-01T00:00:00.000Z');
      ctx.userFindMany.mockResolvedValue([
        await holder('right', {
          mfaEnabledAt: new Date(),
          passwordChangedAt: changed,
        }),
      ]);
      ctx.mfa.stepFor.mockReturnValue('VERIFY');
      await ctx.service.login(deepa.email, 'right', client);
      expect(ctx.mfa.challenge).toHaveBeenCalledWith(deepa.id, changed);
    });
  });

  describe('authenticate', () => {
    const FIVE_MINUTES = 5 * 60 * 1000;
    const tokenFor = () => jwt.signAsync({ sub: deepa.id, sid: SID });

    it('moves lastSeenAt at exactly five minutes with a guarded update, and not a millisecond earlier', async () => {
      const ctx = build();
      const token = await tokenFor();
      const stale = new Date(NOW.getTime() - FIVE_MINUTES);
      ctx.userFindFirst.mockResolvedValue({
        ...deepaRow,
        sessions: [{ id: SID, lastSeenAt: new Date(stale.getTime() + 1) }],
      });
      await ctx.service.authenticate(token);
      expect(ctx.userSessionUpdateMany).not.toHaveBeenCalled();
      ctx.userFindFirst.mockResolvedValue({
        ...deepaRow,
        sessions: [{ id: SID, lastSeenAt: stale }],
      });
      await ctx.service.authenticate(token);
      expect(ctx.userSessionUpdateMany).toHaveBeenCalledWith({
        where: { id: SID, lastSeenAt: { lt: stale } },
        data: { lastSeenAt: NOW },
      });
    });

    it('reads the user active only and the session by id, unrevoked and unexpired', async () => {
      const ctx = build();
      ctx.userFindFirst.mockResolvedValue(null);
      await ctx.service.authenticate(await tokenFor());
      expect(ctx.userFindFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: deepa.id, archivedAt: null },
          select: expect.objectContaining({
            sessions: expect.objectContaining({
              where: { id: SID, revokedAt: null, expiresAt: { gt: NOW } },
            }),
          }),
        }),
      );
    });
  });

  describe('endSession', () => {
    it('ends the named device session and checks the person out at the same instant', async () => {
      const ctx = build();
      const token = await jwt.signAsync({ sub: deepa.id, sid: SID });
      await ctx.service.endSession(token);
      expect(ctx.userSessionUpdateMany).toHaveBeenCalledWith({
        where: { id: SID, userId: deepa.id, revokedAt: null },
        data: { revokedAt: NOW },
      });
      expect(ctx.attendance.closeOnSignOut).toHaveBeenCalledWith(deepa.id, NOW);
    });

    it('does not check out when no live session was ended', async () => {
      const ctx = build();
      ctx.userSessionUpdateMany.mockResolvedValue({ count: 0 });
      await ctx.service.endSession(
        await jwt.signAsync({ sub: deepa.id, sid: SID }),
      );
      expect(ctx.attendance.closeOnSignOut).not.toHaveBeenCalled();
    });

    it('touches nothing for a vendor token, a token without a device session, or a bad token', async () => {
      const ctx = build();
      await ctx.service.endSession(
        await jwt.signAsync({ sub: deepa.id, sid: SID, typ: 'vendor' }),
      );
      await ctx.service.endSession(await jwt.signAsync({ sub: deepa.id }));
      await ctx.service.endSession(await jwt.signAsync({ sid: SID }));
      await expect(ctx.service.endSession('forged')).resolves.toBeUndefined();
      expect(ctx.userSessionUpdateMany).not.toHaveBeenCalled();
      expect(ctx.attendance.closeOnSignOut).not.toHaveBeenCalled();
    });
  });

  describe('changePassword', () => {
    it('writes the guarded update, ends the other devices, extends only the caller device and signs the new version', async () => {
      const ctx = build();
      const oldHash = await hashPassword('old-password');
      ctx.userFindFirst.mockResolvedValue({
        id: deepa.id,
        passwordHash: oldHash,
      });
      ctx.userUpdate.mockResolvedValue({
        id: deepa.id,
        passwordChangedAt: NOW,
      });
      const token = await ctx.service.changePassword(
        deepa,
        SID,
        'old-password',
        'new-password-1',
        IP,
      );
      expect(ctx.userFindFirst).toHaveBeenCalledWith({
        where: { id: deepa.id, archivedAt: null },
        select: { id: true, passwordHash: true },
      });
      expect(ctx.userUpdate).toHaveBeenCalledWith({
        where: { id: deepa.id, passwordHash: oldHash },
        data: {
          passwordHash: expect.stringMatching(/^\$argon2id\$/),
          passwordChangedAt: NOW,
        },
        select: { id: true, passwordChangedAt: true },
      });
      expect(ctx.userSessionUpdateMany).toHaveBeenNthCalledWith(1, {
        where: { userId: deepa.id, id: { not: SID }, revokedAt: null },
        data: { revokedAt: NOW },
      });
      expect(ctx.userSessionUpdateMany).toHaveBeenNthCalledWith(2, {
        where: { userId: deepa.id, id: SID },
        data: { expiresAt: new Date(NOW.getTime() + 60_000) },
      });
      expect(ctx.transaction).toHaveBeenCalledTimes(1);
      await expect(jwt.verifyAsync(token)).resolves.toMatchObject({
        sub: deepa.id,
        sid: SID,
        ver: NOW.getTime(),
      });
    });

    it('is a 401 for a missing or archived user and checks no hash', async () => {
      const ctx = build();
      await expect(
        ctx.service.changePassword(deepa, SID, 'a', 'b-password-1', IP),
      ).rejects.toThrow(new UnauthorizedException('Please sign in.'));
      expect(ctx.transaction).not.toHaveBeenCalled();
    });

    it('rejects a wrong current password with 400 and counts the failure', async () => {
      const ctx = build();
      ctx.userFindFirst.mockResolvedValue({
        id: deepa.id,
        passwordHash: await hashPassword('old-password'),
      });
      const recordFailure = vi.spyOn(ctx.throttle, 'recordFailure');
      await expect(
        ctx.service.changePassword(deepa, SID, 'wrong', 'new-password-1', IP),
      ).rejects.toThrow(new BadRequestException(WRONG_CURRENT_PASSWORD));
      expect(recordFailure).toHaveBeenCalledWith(deepa.email, IP);
      expect(ctx.transaction).not.toHaveBeenCalled();
    });

    it('rethrows a database error that is not the guarded-update miss', async () => {
      const ctx = build();
      ctx.userFindFirst.mockResolvedValue({
        id: deepa.id,
        passwordHash: await hashPassword('old-password'),
      });
      const unique = new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
      });
      ctx.userUpdate.mockRejectedValue(unique);
      await expect(
        ctx.service.changePassword(
          deepa,
          SID,
          'old-password',
          'new-password-1',
          IP,
        ),
      ).rejects.toBe(unique);
      const plain = new Error('db down');
      ctx.userUpdate.mockRejectedValue(plain);
      await expect(
        ctx.service.changePassword(
          deepa,
          SID,
          'old-password',
          'new-password-1',
          IP,
        ),
      ).rejects.toBe(plain);
    });
  });
});
