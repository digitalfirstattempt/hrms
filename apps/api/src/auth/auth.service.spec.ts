import {
  BadRequestException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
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
import { OutsideShiftException } from './shift.js';

const deepa = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'RECRUITER' as const,
  reportsToId: null,
};

/** The row the service reads: the session user plus the shift columns. */
const deepaRow = { ...deepa, shiftStartMinute: null, shiftEndMinute: null };

/** 12:30 UTC = 18:00 in Asia/Kolkata. */
const SIX_PM_IST = new Date('2026-10-10T12:30:00.000Z');

describe('AuthService', () => {
  const jwt = new JwtService({
    secret: 'unit-test-secret',
    signOptions: { expiresIn: 60 },
  });
  let findFirst: ReturnType<typeof vi.fn>;
  let update: ReturnType<typeof vi.fn>;
  let service: AuthService;
  let throttle: LoginThrottle;
  let autoCheckIn: ReturnType<typeof vi.fn>;
  const IP = '203.0.113.7';

  beforeEach(() => {
    findFirst = vi.fn();
    update = vi.fn();
    const prisma = {
      user: { findFirst, update },
    } as unknown as PrismaService;
    throttle = new LoginThrottle(new Clock());
    autoCheckIn = vi.fn().mockResolvedValue(undefined);
    service = new AuthService(prisma, jwt, throttle, {
      autoCheckIn,
    } as unknown as AttendanceService);
  });

  describe('login', () => {
    it("writes the day's check-in after a good sign-in, and not after a wrong password (D-156)", async () => {
      findFirst.mockResolvedValue({
        ...deepaRow,
        passwordHash: await hashPassword('s3cret-pass'),
      });
      await expect(
        service.login(deepa.email, 'wrong-pass', IP),
      ).rejects.toThrow();
      expect(autoCheckIn).not.toHaveBeenCalled();
      await service.login(deepa.email, 's3cret-pass', IP);
      expect(autoCheckIn).toHaveBeenCalledWith(deepa, expect.any(Date));
    });

    it('returns the user without the hash and a token holding only the user id', async () => {
      findFirst.mockResolvedValue({
        ...deepaRow,
        passwordHash: await hashPassword('s3cret-pass'),
      });

      const { user, token } = await service.login(
        deepa.email,
        's3cret-pass',
        IP,
      );

      expect(user).toEqual(deepa);
      const { sub, ...rest } =
        await jwt.verifyAsync<Record<string, unknown>>(token);
      expect(sub).toBe(deepa.id);
      expect(Object.keys(rest).sort()).toEqual(['exp', 'iat']);
    });

    it('only looks up active users', async () => {
      findFirst.mockResolvedValue(null);
      await expect(service.login(deepa.email, 'x', IP)).rejects.toThrow(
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
      await expect(
        service.login('Deepa@Example.COM ', 'x', IP),
      ).rejects.toThrow(UnauthorizedException);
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
      const wrongPassword = service.login(deepa.email, 'wrong', IP);
      await expect(wrongPassword).rejects.toThrow(
        'Email or password is incorrect.',
      );

      findFirst.mockResolvedValueOnce(null);
      const unknownEmail = service.login('nobody@example.com', 'wrong', IP);
      await expect(unknownEmail).rejects.toThrow(
        'Email or password is incorrect.',
      );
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

    it('refuses the right password after the shift ends, with the shift times', async () => {
      await withShift(600, 1080); // 10:00 to 18:00; 18:00 is outside
      const attempt = service.login(deepa.email, 'right', IP);
      await expect(attempt).rejects.toThrow(OutsideShiftException);
      await expect(service.login(deepa.email, 'right', IP)).rejects.toThrow(
        'You can use the app only during your shift, 10:00 to 18:00 India time.',
      );
    });

    it('signs in inside the shift, including an overnight one', async () => {
      await withShift(1020, 120); // 17:00 to 02:00
      await expect(
        service.login(deepa.email, 'right', IP),
      ).resolves.toHaveProperty('user', deepa);
    });

    it('gives a wrong password the usual 401, so the shift never shows', async () => {
      await withShift(600, 1080);
      await expect(service.login(deepa.email, 'wrong', IP)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('does not count an outside-shift sign-in as a failed login', async () => {
      await withShift(600, 1080);
      const recordFailure = vi.spyOn(throttle, 'recordFailure');
      await expect(service.login(deepa.email, 'right', IP)).rejects.toThrow(
        OutsideShiftException,
      );
      expect(recordFailure).not.toHaveBeenCalled();
    });

    it('never holds the Owner to a shift', async () => {
      await withShift(600, 1080, 'BOSS');
      await expect(
        service.login(deepa.email, 'right', IP),
      ).resolves.toHaveProperty('user.role', 'BOSS');
    });

    it('stops an open session outside the shift instead of returning no user', async () => {
      await withShift(600, 1080);
      const token = await jwt.signAsync({ sub: deepa.id });
      await expect(service.userFromToken(token)).rejects.toThrow(
        OutsideShiftException,
      );
    });

    it('lets a route marked allowOutsideShift through after the shift ended, with a fresh role', async () => {
      findFirst.mockResolvedValue({
        ...deepa,
        shiftStartMinute: 600,
        shiftEndMinute: 1080,
      });
      const token = await jwt.signAsync({ sub: deepa.id });
      await expect(service.userFromToken(token)).rejects.toThrow(
        OutsideShiftException,
      );
      await expect(
        service.userFromToken(token, { allowOutsideShift: true }),
      ).resolves.toEqual(deepa);
    });

    it('still refuses an archived user and a bad token with allowOutsideShift', async () => {
      findFirst.mockResolvedValue(null);
      const token = await jwt.signAsync({ sub: deepa.id });
      await expect(
        service.userFromToken(token, { allowOutsideShift: true }),
      ).resolves.toBeNull();
      await expect(
        service.userFromToken('forged', { allowOutsideShift: true }),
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
      await expect(
        service.login(' Deepa@Example.com', 'wrong', IP),
      ).rejects.toThrow(UnauthorizedException);
      expect(recordFailure).toHaveBeenCalledWith(deepa.email, IP);
    });

    it('counts unknown emails too', async () => {
      findFirst.mockResolvedValue(null);
      const recordFailure = vi.spyOn(throttle, 'recordFailure');
      await expect(
        service.login('nobody@example.com', 'wrong', IP),
      ).rejects.toThrow(UnauthorizedException);
      expect(recordFailure).toHaveBeenCalledWith('nobody@example.com', IP);
    });

    it('a locked email gets a 429 before the database or password check, even with the right password', async () => {
      await withPassword('right');
      for (let i = 0; i < MAX_FAILURES_PER_EMAIL; i++) {
        await expect(service.login(deepa.email, 'wrong', IP)).rejects.toThrow(
          UnauthorizedException,
        );
      }
      findFirst.mockClear();

      await expect(
        service.login(deepa.email.toUpperCase(), 'right', IP),
      ).rejects.toThrow(TooManyLoginAttemptsException);
      expect(findFirst).not.toHaveBeenCalled();
    });

    it('a success resets the email counter', async () => {
      await withPassword('right');
      for (let i = 0; i < MAX_FAILURES_PER_EMAIL - 1; i++) {
        await expect(service.login(deepa.email, 'wrong', IP)).rejects.toThrow(
          UnauthorizedException,
        );
      }
      const recordSuccess = vi.spyOn(throttle, 'recordSuccess');
      await service.login(deepa.email, 'right', IP);
      expect(recordSuccess).toHaveBeenCalledWith(deepa.email);

      await expect(service.login(deepa.email, 'wrong', IP)).rejects.toThrow(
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
        service.login(deepa.email, 'wrong', IP).catch((e: unknown) => e),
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
        await expect(service.login(deepa.email, 'x', IP)).rejects.toThrow(
          'db down',
        );
      }
      expect(findFirst).toHaveBeenCalledTimes(MAX_FAILURES_PER_EMAIL + 2);
    });
  });

  describe('userFromToken', () => {
    it('loads the user named by a valid token from the database', async () => {
      findFirst.mockResolvedValue(deepaRow);
      const token = await jwt.signAsync({ sub: deepa.id });

      await expect(service.userFromToken(token)).resolves.toEqual(deepa);
      expect(findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: deepa.id, archivedAt: null } }),
      );
    });

    it('returns null for a token signed with another secret', async () => {
      const forged = await new JwtService({ secret: 'other' }).signAsync({
        sub: deepa.id,
      });
      await expect(service.userFromToken(forged)).resolves.toBeNull();
      expect(findFirst).not.toHaveBeenCalled();
    });

    it('returns null for an expired token', async () => {
      const expired = await jwt.signAsync(
        { sub: deepa.id },
        { expiresIn: -10 },
      );
      await expect(service.userFromToken(expired)).resolves.toBeNull();
    });

    it('returns null for a token without a user id', async () => {
      const token = await jwt.signAsync({ role: 'BOSS' });
      await expect(service.userFromToken(token)).resolves.toBeNull();
      expect(findFirst).not.toHaveBeenCalled();
    });

    it('accepts a token whose ver is the password change time (T-787)', async () => {
      const changed = new Date('2026-10-10T12:30:00.000Z');
      findFirst.mockResolvedValue({ ...deepaRow, passwordChangedAt: changed });
      const token = await jwt.signAsync({
        sub: deepa.id,
        ver: changed.getTime(),
      });
      await expect(service.userFromToken(token)).resolves.toEqual(deepa);
    });

    it('returns null for a token issued before the password was changed (T-787)', async () => {
      const changed = new Date('2026-10-10T12:30:00.000Z');
      findFirst.mockResolvedValue({ ...deepaRow, passwordChangedAt: changed });
      const old = await jwt.signAsync({ sub: deepa.id });
      await expect(service.userFromToken(old)).resolves.toBeNull();
      const older = await jwt.signAsync({
        sub: deepa.id,
        ver: changed.getTime() - 1000,
      });
      await expect(service.userFromToken(older)).resolves.toBeNull();
    });

    it('returns null for a token with a ver when the password was never changed', async () => {
      findFirst.mockResolvedValue({ ...deepaRow, passwordChangedAt: null });
      const token = await jwt.signAsync({ sub: deepa.id, ver: 1 });
      await expect(service.userFromToken(token)).resolves.toBeNull();
    });

    it('returns null for a vendor session token, whatever id it carries (T-701)', async () => {
      const token = await jwt.signAsync({
        sub: deepa.id,
        typ: 'vendor',
        ver: 1,
      });
      await expect(service.userFromToken(token)).resolves.toBeNull();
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
        'old-password',
        'new-password-1',
        IP,
      );

      const payload = await jwt.verifyAsync<Record<string, unknown>>(token);
      expect(payload).toMatchObject({ sub: deepa.id, ver: LATER.getTime() });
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
          service.changePassword(deepa, 'wrong', 'new-password-1', IP),
        ).rejects.toThrow(WRONG_CURRENT_PASSWORD);
      }
      await expect(
        service.changePassword(deepa, 'old-password', 'new-password-1', IP),
      ).rejects.toThrow(TooManyLoginAttemptsException);
      // The same email is locked for sign-in too: one counter.
      await expect(
        service.login(deepa.email, 'old-password', IP),
      ).rejects.toThrow(TooManyLoginAttemptsException);
      expect(update).not.toHaveBeenCalled();
    });

    it('refuses a new password equal to the current one', async () => {
      findFirst.mockResolvedValue({
        id: deepa.id,
        passwordHash: await hashPassword('old-password'),
      });
      await expect(
        service.changePassword(deepa, 'old-password', 'old-password', IP),
      ).rejects.toThrow(new BadRequestException(SAME_PASSWORD));
      expect(update).not.toHaveBeenCalled();
    });

    it('answers 401 when the user is gone', async () => {
      findFirst.mockResolvedValue(null);
      await expect(
        service.changePassword(deepa, 'old-password', 'new-password-1', IP),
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
        service.changePassword(deepa, 'old-password', 'new-password-1', IP),
      ).rejects.toThrow(new ConflictException(PASSWORD_CHANGED_ELSEWHERE));
    });
  });
});
