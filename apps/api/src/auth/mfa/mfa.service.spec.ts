import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { MFA_RECOVERY_CODE_COUNT } from '@fa/shared';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  Clock,
  LoginThrottle,
  TooManyLoginAttemptsException,
} from '../login-throttle.js';
import { BOOTSTRAP_AGENCY_ID } from '../../common/agency.js';
import { hashPassword, verifyPassword } from '../password.js';
import { MfaService, WrongMfaCodeError } from './mfa.service.js';
import { codeForStep, stepOf } from './totp.js';

const KEY = Buffer.alloc(32, 7).toString('base64');
const USER = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: 'u1',
  email: 'deepa@example.com',
  role: 'MANAGER' as const,
};
const IP = '203.0.113.9';
const NOW = new Date('2026-11-05T10:00:00.000Z');

function build(enforce = 'false') {
  const user = {
    findFirst: vi.fn(),
    updateMany: vi.fn(),
    update: vi.fn().mockResolvedValue({}),
  };
  const mfaRecoveryCode = {
    findMany: vi.fn().mockResolvedValue([]),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    createMany: vi.fn().mockResolvedValue({ count: 10 }),
    count: vi.fn().mockResolvedValue(10),
  };
  const mfaEvent = { create: vi.fn().mockResolvedValue({}) };
  const userSession = { updateMany: vi.fn().mockResolvedValue({ count: 1 }) };
  const tx = { user, mfaRecoveryCode, mfaEvent, userSession };
  const prisma = {
    ...tx,
    $transaction: vi.fn((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (t: typeof tx) => Promise<unknown>)(tx)
        : Promise.all(arg as Promise<unknown>[]),
    ),
  } as unknown as PrismaService;
  const throttle = new LoginThrottle(new Clock());
  const jwt = new JwtService({ secret: 'unit-test-secret' });
  const service = new MfaService(
    prisma,
    jwt,
    throttle,
    new ConfigService({
      FIELD_ENCRYPTION_KEYS: `1:${KEY}`,
      FIELD_ENCRYPTION_KEY_ID: '1',
      MFA_ENFORCE: enforce,
    }),
  );
  return {
    service,
    user,
    mfaRecoveryCode,
    mfaEvent,
    userSession,
    throttle,
    jwt,
  };
}

/** Starts an enrolment and returns the secret and the stored cipher. */
async function enrolled(ctx: ReturnType<typeof build>) {
  ctx.user.updateMany.mockResolvedValueOnce({ count: 1 });
  const { secret } = await ctx.service.beginEnrolment(USER);
  const data = ctx.user.updateMany.mock.calls[0]?.[0].data as {
    mfaSecretEnc: string;
  };
  return { secret, cipher: data.mfaSecretEnc };
}

describe('MfaService', () => {
  describe('enforcement', () => {
    it('requires a factor only from the privileged roles and only when MFA_ENFORCE is true', () => {
      const off = build('false').service;
      const on = build('true').service;
      expect(off.enforced).toBe(false);
      expect(on.enforced).toBe(true);
      expect(off.isRequired('BOSS')).toBe(false);
      expect(on.isRequired('BOSS')).toBe(true);
      expect(on.isRequired('MANAGER')).toBe(true);
      expect(on.isRequired('ACCOUNTS')).toBe(true);
      expect(on.isRequired('TL')).toBe(false);
      expect(on.isRequired('RECRUITER')).toBe(false);
    });

    it('decides the sign-in step', () => {
      const off = build('false').service;
      const on = build('true').service;
      expect(off.stepFor('RECRUITER', null)).toBe('NONE');
      expect(off.stepFor('BOSS', null)).toBe('NONE');
      expect(on.stepFor('BOSS', null)).toBe('ENROL');
      expect(on.stepFor('TL', null)).toBe('NONE');
      expect(off.stepFor('RECRUITER', new Date())).toBe('VERIFY');
      expect(on.stepFor('BOSS', new Date())).toBe('VERIFY');
    });

    it('keeps code attempts on their own throttle key, one per email whatever its case', () => {
      const { service } = build();
      expect(service.throttleKey('a@b.c')).toBe('mfa:a@b.c');
      expect(service.throttleKey('  Deepa@Example.COM ')).toBe(
        'mfa:deepa@example.com',
      );
    });

    it('shares one lockout between a mixed-case and a lower-case spelling', async () => {
      const ctx = build();
      ctx.user.findFirst.mockResolvedValue(null);
      const mixed = { id: 'u1', email: 'Deepa@Example.com' };
      for (let i = 0; i < 5; i++) {
        await expect(
          ctx.service.checkCode(mixed, '000000', IP),
        ).rejects.toThrow(WrongMfaCodeError);
      }
      await expect(
        ctx.service.checkCode(
          { id: 'u1', email: 'deepa@example.com' },
          '000000',
          IP,
        ),
      ).rejects.toThrow(TooManyLoginAttemptsException);
    });
  });

  describe('challenge', () => {
    it('names the user, and refuses a session token, a bad token and an expired one', async () => {
      const { service, jwt } = build();
      await expect(
        service.userOfChallenge(await service.challenge('u1', null)),
      ).resolves.toEqual({ userId: 'u1', ver: undefined });
      await expect(
        service.userOfChallenge(await jwt.signAsync({ sub: 'u1' })),
      ).resolves.toBeNull();
      await expect(
        service.userOfChallenge(
          await jwt.signAsync({ sub: 'u1', typ: 'vendor' }),
        ),
      ).resolves.toBeNull();
      await expect(
        service.userOfChallenge(await jwt.signAsync({ typ: 'mfa' })),
      ).resolves.toBeNull();
      await expect(service.userOfChallenge('nonsense')).resolves.toBeNull();
      const expired = await jwt.signAsync(
        { sub: 'u1', typ: 'mfa' },
        { expiresIn: -10 },
      );
      await expect(service.userOfChallenge(expired)).resolves.toBeNull();
    });

    it('carries the password-change time as `ver`, like the session token', async () => {
      const { service } = build();
      const changed = new Date('2026-11-01T08:00:00.000Z');
      await expect(
        service.userOfChallenge(await service.challenge('u1', changed)),
      ).resolves.toEqual({ userId: 'u1', ver: changed.getTime() });
    });
  });

  describe('beginChallengeEnrolment', () => {
    it('refuses to replace a secret handed out under a minute ago, then allows it', async () => {
      const ctx = build();
      ctx.user.updateMany.mockResolvedValue({ count: 1 });
      const t0 = 1_000_000;
      await ctx.service.beginChallengeEnrolment(USER, IP, t0);
      await expect(
        ctx.service.beginChallengeEnrolment(USER, IP, t0 + 59_000),
      ).rejects.toThrow(ConflictException);
      expect(ctx.user.updateMany).toHaveBeenCalledTimes(1);
      await ctx.service.beginChallengeEnrolment(USER, IP, t0 + 60_000);
      expect(ctx.user.updateMany).toHaveBeenCalledTimes(2);
    });

    it('counts each refused call on the code throttle, so the seventh in a minute is a 429; an allowed call is not counted', async () => {
      const ctx = build();
      ctx.user.updateMany.mockResolvedValue({ count: 1 });
      await ctx.service.beginChallengeEnrolment(USER, IP, 1_000_000);
      expect(() =>
        ctx.throttle.assertAllowed(ctx.service.throttleKey(USER.email), IP),
      ).not.toThrow();
      for (let i = 1; i <= 5; i++) {
        await expect(
          ctx.service.beginChallengeEnrolment(USER, IP, 1_000_000 + i),
        ).rejects.toThrow(ConflictException);
      }
      await expect(
        ctx.service.beginChallengeEnrolment(USER, IP, 1_000_100),
      ).rejects.toThrow(TooManyLoginAttemptsException);
      expect(ctx.user.updateMany).toHaveBeenCalledTimes(1);
    });

    it('lets only one of two parallel calls through', async () => {
      const ctx = build();
      ctx.user.updateMany.mockResolvedValue({ count: 1 });
      const results = await Promise.allSettled([
        ctx.service.beginChallengeEnrolment(USER, IP, 5_000_000),
        ctx.service.beginChallengeEnrolment(USER, IP, 5_000_000),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      expect(ctx.user.updateMany).toHaveBeenCalledTimes(1);
    });

    it('forgets the hold when the person turns out to be enrolled already', async () => {
      const ctx = build();
      ctx.user.updateMany.mockResolvedValueOnce({ count: 0 });
      await expect(
        ctx.service.beginChallengeEnrolment(USER, IP, 1_000_000),
      ).rejects.toThrow(ConflictException);
      ctx.user.updateMany.mockResolvedValueOnce({ count: 1 });
      await expect(
        ctx.service.beginChallengeEnrolment(USER, IP, 1_000_010),
      ).resolves.toHaveProperty('secret');
    });
  });

  describe('enrolment', () => {
    it('stores the secret encrypted, never in the clear', async () => {
      const ctx = build();
      const { secret, cipher } = await enrolled(ctx);
      expect(secret).toMatch(/^[A-Z2-7]{32}$/);
      expect(cipher).not.toContain(secret);
      expect(cipher.split('.')).toHaveLength(4);
      expect(ctx.user.updateMany.mock.calls[0]?.[0].where).toEqual({
        id: 'u1',
        archivedAt: null,
        mfaEnabledAt: null,
      });
    });

    it('is a 409 when the person already has a second factor', async () => {
      const ctx = build();
      ctx.user.updateMany.mockResolvedValue({ count: 0 });
      await expect(ctx.service.beginEnrolment(USER)).rejects.toThrow(
        ConflictException,
      );
    });

    it('turns on with a right code and returns ten recovery codes, stored as hashes', async () => {
      const ctx = build();
      const { secret, cipher } = await enrolled(ctx);
      ctx.user.findFirst.mockResolvedValue({
        mfaSecretEnc: cipher,
        mfaEnabledAt: null,
      });
      ctx.user.updateMany.mockResolvedValue({ count: 1 });
      const codes = await ctx.service.confirmEnrolment(
        'u1',
        codeForStep(secret, stepOf(NOW)),
        NOW,
      );
      expect(codes).toHaveLength(MFA_RECOVERY_CODE_COUNT);
      const stored = ctx.mfaRecoveryCode.createMany.mock.calls[0]?.[0].data as {
        userId: string;
        codeHash: string;
      }[];
      expect(stored).toHaveLength(MFA_RECOVERY_CODE_COUNT);
      for (const [i, row] of stored.entries()) {
        expect(row.codeHash).toMatch(/^\$argon2id\$/);
        expect(row.codeHash).not.toContain(codes?.[i]?.replace('-', '') ?? '?');
      }
      expect(ctx.user.updateMany).toHaveBeenLastCalledWith({
        where: { id: 'u1', mfaEnabledAt: null, mfaSecretEnc: cipher },
        data: { mfaEnabledAt: NOW, mfaLastStep: stepOf(NOW) },
      });
      expect(ctx.mfaEvent.create).toHaveBeenCalledWith({
        data: { userId: 'u1', actorId: 'u1', kind: 'ENROLLED' },
      });
    });

    it('returns null for a wrong code and writes nothing', async () => {
      const ctx = build();
      const { cipher } = await enrolled(ctx);
      ctx.user.findFirst.mockResolvedValue({
        mfaSecretEnc: cipher,
        mfaEnabledAt: null,
      });
      await expect(
        ctx.service.confirmEnrolment('u1', '000000', NOW),
      ).resolves.toBeNull();
      expect(ctx.mfaRecoveryCode.createMany).not.toHaveBeenCalled();
    });

    it('is 409 when already on or gone, and 400 with no setup started', async () => {
      const ctx = build();
      ctx.user.findFirst.mockResolvedValueOnce({
        mfaSecretEnc: 'x',
        mfaEnabledAt: new Date(),
      });
      await expect(
        ctx.service.confirmEnrolment('u1', '123456', NOW),
      ).rejects.toThrow(ConflictException);
      ctx.user.findFirst.mockResolvedValueOnce(null);
      await expect(
        ctx.service.confirmEnrolment('u1', '123456', NOW),
      ).rejects.toThrow(ConflictException);
      ctx.user.findFirst.mockResolvedValueOnce({
        mfaSecretEnc: null,
        mfaEnabledAt: null,
      });
      await expect(
        ctx.service.confirmEnrolment('u1', '123456', NOW),
      ).rejects.toThrow(BadRequestException);
    });

    it('is a 409 when the setup was replaced while the code was checked', async () => {
      const ctx = build();
      const { secret, cipher } = await enrolled(ctx);
      ctx.user.findFirst.mockResolvedValue({
        mfaSecretEnc: cipher,
        mfaEnabledAt: null,
      });
      ctx.user.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        ctx.service.confirmEnrolment(
          'u1',
          codeForStep(secret, stepOf(NOW)),
          NOW,
        ),
      ).rejects.toThrow(ConflictException);
      expect(ctx.mfaEvent.create).not.toHaveBeenCalled();
    });
  });

  describe('checkCode', () => {
    async function withFactor() {
      const ctx = build();
      const { secret, cipher } = await enrolled(ctx);
      ctx.user.updateMany.mockReset();
      ctx.user.findFirst.mockResolvedValue({
        mfaSecretEnc: cipher,
        mfaLastStep: null,
      });
      return { ...ctx, secret };
    }

    it('accepts a right code once and records the step', async () => {
      const ctx = await withFactor();
      ctx.user.updateMany.mockResolvedValue({ count: 1 });
      const code = codeForStep(ctx.secret, stepOf(new Date()));
      await expect(ctx.service.checkCode(USER, code, IP)).resolves.toBe('TOTP');
      expect(ctx.user.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'u1',
          OR: [
            { mfaLastStep: null },
            { mfaLastStep: { lt: stepOf(new Date()) } },
          ],
        },
        data: { mfaLastStep: stepOf(new Date()) },
      });
    });

    it('refuses a code whose step another request just took', async () => {
      const ctx = await withFactor();
      ctx.user.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        ctx.service.checkCode(
          USER,
          codeForStep(ctx.secret, stepOf(new Date())),
          IP,
        ),
      ).rejects.toThrow(WrongMfaCodeError);
    });

    it('refuses a code from a step already used', async () => {
      const ctx = await withFactor();
      const step = stepOf(new Date());
      ctx.user.findFirst.mockResolvedValue({
        mfaSecretEnc: (await enrolled(build())).cipher,
        mfaLastStep: step + 5,
      });
      await expect(ctx.service.checkCode(USER, '123456', IP)).rejects.toThrow(
        WrongMfaCodeError,
      );
    });

    it('refuses a wrong code, junk, and a person with no factor', async () => {
      const ctx = await withFactor();
      await expect(ctx.service.checkCode(USER, '000000', IP)).rejects.toThrow(
        WrongMfaCodeError,
      );
      await expect(
        ctx.service.checkCode(USER, 'not a code', IP),
      ).rejects.toThrow(WrongMfaCodeError);
      ctx.user.findFirst.mockResolvedValue(null);
      await expect(ctx.service.checkCode(USER, '123456', IP)).rejects.toThrow(
        WrongMfaCodeError,
      );
    });

    it('uses a recovery code once: marked used, event written', async () => {
      const ctx = await withFactor();
      ctx.mfaRecoveryCode.findMany.mockResolvedValue([
        { id: 'r0', codeHash: await hashPassword('ZZZZZZZZZZ') },
        { id: 'r1', codeHash: await hashPassword('ABCDEFGHJK') },
      ]);
      await expect(
        ctx.service.checkCode(USER, 'abcde-fghjk', IP),
      ).resolves.toBe('RECOVERY');
      expect(ctx.mfaRecoveryCode.updateMany).toHaveBeenCalledWith({
        where: { id: 'r1', usedAt: null },
        data: { usedAt: expect.any(Date) },
      });
      expect(ctx.mfaEvent.create).toHaveBeenCalledWith({
        data: { userId: 'u1', actorId: 'u1', kind: 'RECOVERY_CODE_USED' },
      });
    });

    it('refuses a recovery code another request just used, and one that is not on file', async () => {
      const ctx = await withFactor();
      ctx.mfaRecoveryCode.findMany.mockResolvedValue([
        { id: 'r1', codeHash: await hashPassword('ABCDEFGHJK') },
      ]);
      ctx.mfaRecoveryCode.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        ctx.service.checkCode(USER, 'ABCDE-FGHJK', IP),
      ).rejects.toThrow(WrongMfaCodeError);
      await expect(
        ctx.service.checkCode(USER, 'KKKKK-KKKKK', IP),
      ).rejects.toThrow(WrongMfaCodeError);
      expect(ctx.mfaEvent.create).not.toHaveBeenCalled();
    });

    it('locks after five wrong codes, even for a right one, and a right one clears the count', async () => {
      const ctx = await withFactor();
      ctx.user.updateMany.mockResolvedValue({ count: 1 });
      for (let i = 0; i < 4; i++) {
        await expect(ctx.service.checkCode(USER, '000000', IP)).rejects.toThrow(
          WrongMfaCodeError,
        );
      }
      const right = codeForStep(ctx.secret, stepOf(new Date()));
      await expect(ctx.service.checkCode(USER, right, IP)).resolves.toBe(
        'TOTP',
      );
      for (let i = 0; i < 5; i++) {
        await expect(ctx.service.checkCode(USER, '000000', IP)).rejects.toThrow(
          WrongMfaCodeError,
        );
      }
      await expect(ctx.service.checkCode(USER, right, IP)).rejects.toThrow(
        TooManyLoginAttemptsException,
      );
    });

    it('does not count its failures against the password throttle key', async () => {
      const ctx = await withFactor();
      for (let i = 0; i < 5; i++) {
        await expect(ctx.service.checkCode(USER, '000000', IP)).rejects.toThrow(
          WrongMfaCodeError,
        );
      }
      expect(() =>
        ctx.throttle.assertAllowed(USER.email, '198.51.100.1'),
      ).not.toThrow();
      expect(() =>
        ctx.throttle.assertAllowed(
          ctx.service.throttleKey(USER.email),
          '198.51.100.1',
        ),
      ).toThrow(TooManyLoginAttemptsException);
    });
  });

  describe('own account', () => {
    it('enableOwn returns the codes, or a 400 and a counted failure for a wrong code', async () => {
      const ctx = build();
      const { secret, cipher } = await enrolled(ctx);
      ctx.user.findFirst.mockResolvedValue({
        mfaSecretEnc: cipher,
        mfaEnabledAt: null,
      });
      ctx.user.updateMany.mockResolvedValue({ count: 1 });
      await expect(ctx.service.enableOwn(USER, '000000', IP)).rejects.toThrow(
        'That code is not correct.',
      );
      const codes = await ctx.service.enableOwn(
        USER,
        codeForStep(secret, stepOf(new Date())),
        IP,
      );
      expect(codes).toHaveLength(MFA_RECOVERY_CODE_COUNT);
    });

    it('renewOwn replaces every code after a right code, and logs it', async () => {
      const ctx = build();
      const { secret, cipher } = await enrolled(ctx);
      ctx.user.findFirst.mockResolvedValue({
        mfaSecretEnc: cipher,
        mfaLastStep: null,
      });
      ctx.user.updateMany.mockResolvedValue({ count: 1 });
      await expect(ctx.service.renewOwn(USER, '000000', IP)).rejects.toThrow(
        BadRequestException,
      );
      const codes = await ctx.service.renewOwn(
        USER,
        codeForStep(secret, stepOf(new Date())),
        IP,
      );
      expect(codes).toHaveLength(MFA_RECOVERY_CODE_COUNT);
      expect(ctx.mfaRecoveryCode.deleteMany).toHaveBeenCalledWith({
        where: { userId: 'u1' },
      });
      expect(ctx.mfaEvent.create).toHaveBeenCalledWith({
        data: { userId: 'u1', actorId: 'u1', kind: 'RECOVERY_CODES_RENEWED' },
      });
    });

    it('a code attempt that is locked is a 429, not a 400', async () => {
      const ctx = build();
      const { cipher } = await enrolled(ctx);
      ctx.user.findFirst.mockResolvedValue({
        mfaSecretEnc: cipher,
        mfaLastStep: null,
      });
      for (let i = 0; i < 5; i++) {
        await expect(ctx.service.renewOwn(USER, '000000', IP)).rejects.toThrow(
          BadRequestException,
        );
      }
      await expect(ctx.service.renewOwn(USER, '000000', IP)).rejects.toThrow(
        TooManyLoginAttemptsException,
      );
    });

    it('disableOwn needs the password and a code, clears every trace, logs it', async () => {
      const ctx = build();
      const { secret, cipher } = await enrolled(ctx);
      const passwordHash = await hashPassword('s3cret-pass');
      ctx.user.findFirst.mockImplementation(
        (args: { select: Record<string, boolean> }) =>
          Promise.resolve(
            args.select.passwordHash
              ? { passwordHash }
              : { mfaSecretEnc: cipher, mfaLastStep: null },
          ),
      );
      ctx.user.updateMany.mockResolvedValue({ count: 1 });
      const code = codeForStep(secret, stepOf(new Date()));
      await expect(
        ctx.service.disableOwn(USER, 'wrong', code, IP),
      ).rejects.toThrow('Your current password is incorrect.');
      await expect(
        ctx.service.disableOwn(USER, 's3cret-pass', '000000', IP),
      ).rejects.toThrow(BadRequestException);
      await ctx.service.disableOwn(USER, 's3cret-pass', code, IP);
      expect(ctx.user.update).toHaveBeenCalledWith({
        where: { id: 'u1' },
        data: { mfaSecretEnc: null, mfaEnabledAt: null, mfaLastStep: null },
      });
      expect(ctx.mfaRecoveryCode.deleteMany).toHaveBeenCalledWith({
        where: { userId: 'u1' },
      });
      expect(ctx.userSession.updateMany).not.toHaveBeenCalled();
      expect(ctx.mfaEvent.create).toHaveBeenCalledWith({
        data: { userId: 'u1', actorId: 'u1', kind: 'DISABLED' },
      });
    });

    it('disableOwn is refused for a role that must keep it on, and for an unknown person it is a wrong password', async () => {
      const on = build('true');
      await expect(
        on.service.disableOwn(USER, 'x', '123456', IP),
      ).rejects.toThrow(ForbiddenException);
      const off = build('false');
      off.user.findFirst.mockResolvedValue(null);
      await expect(
        off.service.disableOwn(USER, 'x', '123456', IP),
      ).rejects.toThrow(BadRequestException);
    });

    it('parallel wrong passwords cannot overshoot the limit', async () => {
      const ctx = build();
      ctx.user.findFirst.mockResolvedValue({
        passwordHash: await hashPassword('right-pass'),
      });
      const results = await Promise.allSettled(
        Array.from({ length: 12 }, () =>
          ctx.service.disableOwn(USER, 'wrong', '123456', IP),
        ),
      );
      const wrong = results.filter(
        (r) =>
          r.status === 'rejected' && r.reason instanceof BadRequestException,
      );
      const locked = results.filter(
        (r) =>
          r.status === 'rejected' &&
          r.reason instanceof TooManyLoginAttemptsException,
      );
      expect(wrong).toHaveLength(5);
      expect(locked).toHaveLength(7);
    });

    it('a right password does not clear the code failures', async () => {
      const ctx = build();
      ctx.user.findFirst.mockResolvedValue({
        passwordHash: await hashPassword('right-pass'),
        mfaSecretEnc: null,
      });
      for (let i = 0; i < 5; i++) {
        await expect(
          ctx.service.disableOwn(USER, 'right-pass', '000000', IP),
        ).rejects.toThrow(BadRequestException);
      }
      await expect(
        ctx.service.disableOwn(USER, 'right-pass', '000000', IP),
      ).rejects.toThrow(TooManyLoginAttemptsException);
    });

    it('wrong passwords lock the code throttle too', async () => {
      const ctx = build();
      ctx.user.findFirst.mockResolvedValue({
        passwordHash: await hashPassword('right-pass'),
      });
      for (let i = 0; i < 5; i++) {
        await expect(
          ctx.service.disableOwn(USER, 'wrong', '123456', IP),
        ).rejects.toThrow(BadRequestException);
      }
      await expect(
        ctx.service.disableOwn(USER, 'right-pass', '123456', IP),
      ).rejects.toThrow(TooManyLoginAttemptsException);
    });
  });

  describe('reset by the Owner', () => {
    it('clears the factor, signs the person out everywhere and logs who did it', async () => {
      const ctx = build();
      ctx.user.findFirst.mockResolvedValue({ id: 'u2' });
      await ctx.service.reset('u2', 'owner1');
      expect(ctx.user.update).toHaveBeenCalledWith({
        where: { id: 'u2' },
        data: { mfaSecretEnc: null, mfaEnabledAt: null, mfaLastStep: null },
      });
      expect(ctx.userSession.updateMany).toHaveBeenCalledWith({
        where: { userId: 'u2', revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
      expect(ctx.mfaEvent.create).toHaveBeenCalledWith({
        data: { userId: 'u2', actorId: 'owner1', kind: 'RESET' },
      });
    });

    it('is a 404 for an unknown or archived person', async () => {
      const ctx = build();
      ctx.user.findFirst.mockResolvedValue(null);
      await expect(ctx.service.reset('nobody', 'owner1')).rejects.toThrow(
        NotFoundException,
      );
      expect(ctx.user.update).not.toHaveBeenCalled();
    });

    describe('step-up', () => {
      const OWNER = {
        id: 'u1',
        email: 'Owner@Example.com',
        agencyId: BOOTSTRAP_AGENCY_ID,
      };

      async function ownerWithFactor() {
        const ctx = build();
        const { secret, cipher } = await enrolled(ctx);
        ctx.user.updateMany.mockReset();
        ctx.user.updateMany.mockResolvedValue({ count: 1 });
        // 1st: target exists, 2nd: Owner's factor on, then verify() reads the secret.
        ctx.user.findFirst.mockImplementation(
          (args: { where: { id: string } }) =>
            Promise.resolve(
              args.where.id === 'u2'
                ? { id: 'u2' }
                : {
                    id: 'u1',
                    mfaEnabledAt: new Date(),
                    mfaSecretEnc: cipher,
                    mfaLastStep: null,
                  },
            ),
        );
        return { ...ctx, secret };
      }

      it('needs no code when the Owner has no second factor', async () => {
        const ctx = build();
        ctx.user.findFirst.mockImplementation(
          (args: { where: { id: string } }) =>
            Promise.resolve(
              args.where.id === 'u2' ? { id: 'u2' } : { mfaEnabledAt: null },
            ),
        );
        await ctx.service.resetAs(OWNER, 'u2', undefined, IP);
        expect(ctx.mfaEvent.create).toHaveBeenCalledWith({
          data: { userId: 'u2', actorId: 'u1', kind: 'RESET' },
        });
      });

      it('refuses a missing code when the Owner has a factor, and changes nothing', async () => {
        const ctx = await ownerWithFactor();
        await expect(
          ctx.service.resetAs(OWNER, 'u2', undefined, IP),
        ).rejects.toThrow(BadRequestException);
        expect(ctx.user.update).not.toHaveBeenCalled();
      });

      it('refuses a wrong code, counts it, and locks after five', async () => {
        const ctx = await ownerWithFactor();
        for (let i = 0; i < 5; i++) {
          await expect(
            ctx.service.resetAs(OWNER, 'u2', '000000', IP),
          ).rejects.toThrow(BadRequestException);
        }
        await expect(
          ctx.service.resetAs(OWNER, 'u2', '000000', IP),
        ).rejects.toThrow(TooManyLoginAttemptsException);
        expect(ctx.user.update).not.toHaveBeenCalled();
      });

      it("resets with the Owner's current code", async () => {
        const ctx = await ownerWithFactor();
        const code = codeForStep(ctx.secret, stepOf(new Date()));
        await ctx.service.resetAs(OWNER, 'u2', code, IP);
        expect(ctx.user.update).toHaveBeenCalledWith({
          where: { id: 'u2' },
          data: { mfaSecretEnc: null, mfaEnabledAt: null, mfaLastStep: null },
        });
      });

      it('is a 404 for an unknown person before any code is checked', async () => {
        const ctx = build();
        ctx.user.findFirst.mockResolvedValue(null);
        await expect(
          ctx.service.resetAs(OWNER, 'nobody', '123456', IP),
        ).rejects.toThrow(NotFoundException);
      });
    });
  });

  describe('status', () => {
    it('counts the unused recovery codes of someone who is enrolled', async () => {
      const ctx = build('true');
      ctx.user.findFirst.mockResolvedValue({ mfaEnabledAt: new Date() });
      ctx.mfaRecoveryCode.count.mockResolvedValue(7);
      await expect(
        ctx.service.status({
          id: 'u1',
          role: 'BOSS',
        }),
      ).resolves.toEqual({
        enabled: true,
        required: true,
        recoveryCodesLeft: 7,
      });
      expect(ctx.mfaRecoveryCode.count).toHaveBeenCalledWith({
        where: { userId: 'u1', usedAt: null },
      });
    });

    it('says off with no count for someone who is not', async () => {
      const ctx = build('false');
      ctx.user.findFirst.mockResolvedValue({ mfaEnabledAt: null });
      await expect(
        ctx.service.status({
          id: 'u1',
          role: 'RECRUITER',
        }),
      ).resolves.toEqual({
        enabled: false,
        required: false,
        recoveryCodesLeft: 0,
      });
      expect(ctx.mfaRecoveryCode.count).not.toHaveBeenCalled();
      ctx.user.findFirst.mockResolvedValue(null);
      await expect(
        ctx.service.status({
          id: 'gone',
          role: 'TL',
        }),
      ).resolves.toMatchObject({ enabled: false });
    });
  });
});

describe('MfaService rules', () => {
  const OWNER = {
    id: 'u1',
    email: 'owner@example.com',
    agencyId: BOOTSTRAP_AGENCY_ID,
  };

  describe('challenge token', () => {
    it('is typed mfa, lives five minutes and carries ver only after a password change', async () => {
      const { service, jwt } = build();
      const changed = new Date('2026-11-01T08:00:00.000Z');
      const plain = jwt.decode(await service.challenge('u1', null)) as Record<
        string,
        unknown
      >;
      expect(plain).toMatchObject({ sub: 'u1', typ: 'mfa' });
      expect(plain).not.toHaveProperty('ver');
      expect((plain.exp as number) - (plain.iat as number)).toBe(300);
      const versioned = jwt.decode(
        await service.challenge('u1', changed),
      ) as Record<string, unknown>;
      expect(versioned.ver).toBe(changed.getTime());
    });

    it('reads a ver that is not a number as absent', async () => {
      const { service, jwt } = build();
      const token = await jwt.signAsync({ sub: 'u1', typ: 'mfa', ver: 'abc' });
      await expect(service.userOfChallenge(token)).resolves.toEqual({
        userId: 'u1',
        ver: undefined,
      });
    });
  });

  describe('pending secret hold', () => {
    it('refuses at 59 999 ms and allows at exactly 60 000 ms', async () => {
      const ctx = build();
      ctx.user.updateMany.mockResolvedValue({ count: 1 });
      await ctx.service.beginChallengeEnrolment(USER, IP, 2_000_000);
      await expect(
        ctx.service.beginChallengeEnrolment(USER, IP, 2_059_999),
      ).rejects.toThrow(ConflictException);
      await expect(
        ctx.service.beginChallengeEnrolment(USER, IP, 2_060_000),
      ).resolves.toHaveProperty('secret');
    });

    it('prunes expired holds and then evicts the oldest at the cap', async () => {
      const ctx = build();
      ctx.user.updateMany.mockResolvedValue({ count: 1 });
      const held = (
        ctx.service as unknown as { pendingIssuedAt: Map<string, number> }
      ).pendingIssuedAt;
      const now = 9_000_000;
      for (let i = 0; i < 10_000; i++) held.set(`old-${i}`, now - 120_000);
      await ctx.service.beginChallengeEnrolment(
        { id: 'fresh', email: 'fresh@example.com' },
        IP,
        now,
      );
      expect(held.size).toBe(1);
      expect(held.has('fresh')).toBe(true);

      held.clear();
      for (let i = 0; i < 10_000; i++) held.set(`live-${i}`, now - 1_000);
      await ctx.service.beginChallengeEnrolment(
        { id: 'newer', email: 'newer@example.com' },
        IP,
        now,
      );
      expect(held.size).toBe(10_000);
      expect(held.has('live-0')).toBe(false);
      expect(held.has('live-1')).toBe(true);
      expect(held.has('newer')).toBe(true);
    });

    it('clears the hold when the setup write fails, so a retry is allowed', async () => {
      const ctx = build();
      ctx.user.updateMany.mockRejectedValueOnce(new Error('db down'));
      await expect(
        ctx.service.beginChallengeEnrolment(USER, IP, 3_000_000),
      ).rejects.toThrow('db down');
      ctx.user.updateMany.mockResolvedValueOnce({ count: 1 });
      await expect(
        ctx.service.beginChallengeEnrolment(USER, IP, 3_000_010),
      ).resolves.toHaveProperty('secret');
    });
  });

  describe('beginEnrolment', () => {
    it('returns an otpauth link for the issuer and the email and writes a fresh step', async () => {
      const ctx = build();
      ctx.user.updateMany.mockResolvedValue({ count: 1 });
      const { secret, otpauthUrl } = await ctx.service.beginEnrolment(USER);
      expect(otpauthUrl).toContain('otpauth://totp/');
      expect(otpauthUrl).toContain(encodeURIComponent('First Attempt HRMS'));
      expect(otpauthUrl).toContain(encodeURIComponent(USER.email));
      expect(otpauthUrl).toContain(secret);
      expect(ctx.user.updateMany.mock.calls[0]?.[0].data).toMatchObject({
        mfaLastStep: null,
      });
    });
  });

  describe('code checks', () => {
    async function withFactor() {
      const ctx = build();
      const { secret, cipher } = await enrolled(ctx);
      ctx.user.updateMany.mockReset();
      ctx.user.findFirst.mockResolvedValue({
        mfaSecretEnc: cipher,
        mfaLastStep: null,
      });
      return { ...ctx, secret };
    }

    it('reads only an active person whose factor is on', async () => {
      const ctx = await withFactor();
      await expect(ctx.service.checkCode(USER, '000000', IP)).rejects.toThrow(
        WrongMfaCodeError,
      );
      expect(ctx.user.findFirst).toHaveBeenCalledWith({
        where: { id: 'u1', archivedAt: null, mfaEnabledAt: { not: null } },
        select: { mfaSecretEnc: true, mfaLastStep: true },
      });
    });

    it('does not read the recovery codes for text that is neither six digits nor a recovery code', async () => {
      const ctx = await withFactor();
      for (const junk of ['abc!', '12345', '1234567', '']) {
        await expect(ctx.service.checkCode(USER, junk, IP)).rejects.toThrow(
          WrongMfaCodeError,
        );
      }
      expect(ctx.mfaRecoveryCode.findMany).not.toHaveBeenCalled();
    });

    it('reads only the unused recovery codes of the person', async () => {
      const ctx = await withFactor();
      await expect(
        ctx.service.checkCode(USER, 'ABCDE-FGHJK', IP),
      ).rejects.toThrow(WrongMfaCodeError);
      expect(ctx.mfaRecoveryCode.findMany).toHaveBeenCalledWith({
        where: { userId: 'u1', usedAt: null },
        select: { id: true, codeHash: true },
      });
      expect(ctx.mfaRecoveryCode.updateMany).not.toHaveBeenCalled();
    });

    it('accepts a six-digit code with spaces around it', async () => {
      const ctx = await withFactor();
      ctx.user.updateMany.mockResolvedValue({ count: 1 });
      const code = codeForStep(ctx.secret, stepOf(new Date()));
      await expect(ctx.service.checkCode(USER, ` ${code} `, IP)).resolves.toBe(
        'TOTP',
      );
    });

    it('hashes each recovery code without its dash, so the code a person types verifies', async () => {
      const ctx = build();
      const { secret, cipher } = await enrolled(ctx);
      ctx.user.findFirst.mockResolvedValue({
        mfaSecretEnc: cipher,
        mfaEnabledAt: null,
      });
      ctx.user.updateMany.mockResolvedValue({ count: 1 });
      const codes = await ctx.service.confirmEnrolment(
        'u1',
        codeForStep(secret, stepOf(NOW)),
        NOW,
      );
      const stored = ctx.mfaRecoveryCode.createMany.mock.calls[0]?.[0].data as {
        codeHash: string;
      }[];
      expect(codes).toHaveLength(MFA_RECOVERY_CODE_COUNT);
      expect(new Set(codes).size).toBe(MFA_RECOVERY_CODE_COUNT);
      const [first] = codes ?? [];
      expect(first).toMatch(/^[A-Z0-9]{5}-[A-Z0-9]{5}$/);
      expect(
        await verifyPassword(stored[0].codeHash, first.replace('-', '')),
      ).toBe(true);
      expect(await verifyPassword(stored[0].codeHash, first)).toBe(false);
    });

    it('writes nothing for a confirmation that loses the race (409) and replaces no codes', async () => {
      const ctx = build();
      const { secret, cipher } = await enrolled(ctx);
      ctx.user.findFirst.mockResolvedValue({
        mfaSecretEnc: cipher,
        mfaEnabledAt: null,
      });
      ctx.user.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        ctx.service.confirmEnrolment(
          'u1',
          codeForStep(secret, stepOf(NOW)),
          NOW,
        ),
      ).rejects.toThrow(new ConflictException('Try again.'));
      expect(ctx.mfaRecoveryCode.deleteMany).not.toHaveBeenCalled();
      expect(ctx.mfaRecoveryCode.createMany).not.toHaveBeenCalled();
    });
  });

  describe('own account', () => {
    it('enableOwn passes a 409 through and does not count it as a wrong code', async () => {
      const ctx = build();
      ctx.user.findFirst.mockResolvedValue({
        mfaSecretEnc: 'x',
        mfaEnabledAt: new Date(),
      });
      for (let i = 0; i < 8; i++) {
        await expect(ctx.service.enableOwn(USER, '000000', IP)).rejects.toThrow(
          ConflictException,
        );
      }
    });

    it('renewOwn replaces nothing for a wrong code', async () => {
      const ctx = build();
      ctx.user.findFirst.mockResolvedValue(null);
      await expect(ctx.service.renewOwn(USER, '000000', IP)).rejects.toThrow(
        new BadRequestException('That code is not correct.'),
      );
      expect(ctx.mfaRecoveryCode.deleteMany).not.toHaveBeenCalled();
      expect(ctx.mfaRecoveryCode.createMany).not.toHaveBeenCalled();
      expect(ctx.mfaEvent.create).not.toHaveBeenCalled();
    });

    it('disableOwn is refused for a required role before the password is read or the throttle used', async () => {
      const ctx = build('true');
      await expect(
        ctx.service.disableOwn({ ...USER, role: 'BOSS' }, 'x', '123456', IP),
      ).rejects.toThrow(
        new ForbiddenException('Your role must keep two-step verification on.'),
      );
      expect(ctx.user.findFirst).not.toHaveBeenCalled();
      expect(() =>
        ctx.throttle.assertAllowed(ctx.service.throttleKey(USER.email), IP),
      ).not.toThrow();
    });

    it('disableOwn with a wrong password counts a failure and never reads the factor', async () => {
      const ctx = build();
      ctx.user.findFirst.mockResolvedValue({
        passwordHash: await hashPassword('right-pass'),
      });
      await expect(
        ctx.service.disableOwn(USER, 'wrong', '123456', IP),
      ).rejects.toThrow('Your current password is incorrect.');
      expect(ctx.user.findFirst).toHaveBeenCalledTimes(1);
      expect(ctx.user.findFirst).toHaveBeenCalledWith({
        where: { id: 'u1', archivedAt: null },
        select: { passwordHash: true },
      });
      expect(ctx.user.update).not.toHaveBeenCalled();
    });

    it('disableOwn with the right password and a wrong code keeps the factor on', async () => {
      const ctx = build();
      ctx.user.findFirst.mockImplementation(
        (args: { select: Record<string, boolean> }) =>
          Promise.resolve(
            args.select.passwordHash
              ? { passwordHash: 'unused' }
              : { mfaSecretEnc: null, mfaLastStep: null },
          ),
      );
      vi.spyOn(ctx.service, 'verifyPasswordOf').mockResolvedValue(true);
      await expect(
        ctx.service.disableOwn(USER, 'right-pass', '000000', IP),
      ).rejects.toThrow(new BadRequestException('That code is not correct.'));
      expect(ctx.user.update).not.toHaveBeenCalled();
      expect(ctx.mfaEvent.create).not.toHaveBeenCalled();
      expect(ctx.mfaRecoveryCode.deleteMany).not.toHaveBeenCalled();
    });

    it('verifyPasswordOf is false for an archived or unknown person and reads only active ones', async () => {
      const ctx = build();
      ctx.user.findFirst.mockResolvedValue(null);
      await expect(ctx.service.verifyPasswordOf('u1', 'x')).resolves.toBe(
        false,
      );
      expect(ctx.user.findFirst).toHaveBeenCalledWith({
        where: { id: 'u1', archivedAt: null },
        select: { passwordHash: true },
      });
      ctx.user.findFirst.mockResolvedValue({
        passwordHash: await hashPassword('right-pass'),
      });
      await expect(
        ctx.service.verifyPasswordOf('u1', 'right-pass'),
      ).resolves.toBe(true);
      await expect(ctx.service.verifyPasswordOf('u1', 'nope')).resolves.toBe(
        false,
      );
    });

    it('status reads the required flag from the role and counts only unused codes', async () => {
      const ctx = build('true');
      ctx.user.findFirst.mockResolvedValue({ mfaEnabledAt: new Date() });
      ctx.mfaRecoveryCode.count.mockResolvedValue(0);
      await expect(
        ctx.service.status({ id: 'u1', role: 'TL' }),
      ).resolves.toEqual({
        enabled: true,
        required: false,
        recoveryCodesLeft: 0,
      });
      expect(ctx.user.findFirst).toHaveBeenCalledWith({
        where: { id: 'u1' },
        select: { mfaEnabledAt: true },
      });
    });
  });

  describe('Owner reset', () => {
    it('looks the person up inside the Owner agency, active only, and 404s for another agency before any code check', async () => {
      const ctx = build();
      ctx.user.findFirst.mockResolvedValue(null);
      await expect(
        ctx.service.resetAs(OWNER, 'other-agency-user', '123456', IP),
      ).rejects.toThrow(new NotFoundException('Person not found.'));
      expect(ctx.user.findFirst).toHaveBeenCalledTimes(1);
      expect(ctx.user.findFirst).toHaveBeenCalledWith({
        where: {
          id: 'other-agency-user',
          archivedAt: null,
          agencyId: BOOTSTRAP_AGENCY_ID,
        },
        select: { id: true },
      });
      expect(ctx.user.update).not.toHaveBeenCalled();
      expect(ctx.mfaEvent.create).not.toHaveBeenCalled();
    });

    it('resets a person of the agency: clears the factor, ends their sessions, logs the Owner as actor', async () => {
      const ctx = build();
      ctx.user.findFirst.mockImplementation((args: { where: { id: string } }) =>
        Promise.resolve(
          args.where.id === 'u2' ? { id: 'u2' } : { mfaEnabledAt: null },
        ),
      );
      await ctx.service.resetAs(OWNER, 'u2', undefined, IP);
      expect(ctx.user.findFirst).toHaveBeenNthCalledWith(2, {
        where: { id: 'u1', archivedAt: null },
        select: { mfaEnabledAt: true },
      });
      expect(ctx.mfaRecoveryCode.deleteMany).toHaveBeenCalledWith({
        where: { userId: 'u2' },
      });
      expect(ctx.userSession.updateMany).toHaveBeenCalledWith({
        where: { userId: 'u2', revokedAt: null },
        data: { revokedAt: expect.any(Date) },
      });
      expect(ctx.mfaEvent.create).toHaveBeenCalledWith({
        data: { userId: 'u2', actorId: 'u1', kind: 'RESET' },
      });
    });

    it('asks for the Owner code when the Owner has a factor on, without counting a missing code', async () => {
      const ctx = build();
      ctx.user.findFirst.mockImplementation((args: { where: { id: string } }) =>
        Promise.resolve(
          args.where.id === 'u2' ? { id: 'u2' } : { mfaEnabledAt: new Date() },
        ),
      );
      for (let i = 0; i < 8; i++) {
        await expect(
          ctx.service.resetAs(OWNER, 'u2', undefined, IP),
        ).rejects.toThrow(
          new BadRequestException(
            'Enter your current two-step verification code.',
          ),
        );
      }
      expect(ctx.user.update).not.toHaveBeenCalled();
      expect(ctx.userSession.updateMany).not.toHaveBeenCalled();
    });

    it('reset without an agency applies no agency filter (the caller must be trusted)', async () => {
      const ctx = build();
      ctx.user.findFirst.mockResolvedValue({ id: 'u2' });
      await ctx.service.reset('u2', 'owner1');
      expect(ctx.user.findFirst).toHaveBeenCalledWith({
        where: { id: 'u2', archivedAt: null },
        select: { id: true },
      });
      await ctx.service.reset('u2', 'owner1', BOOTSTRAP_AGENCY_ID);
      expect(ctx.user.findFirst).toHaveBeenLastCalledWith({
        where: { id: 'u2', archivedAt: null, agencyId: BOOTSTRAP_AGENCY_ID },
        select: { id: true },
      });
    });
  });

  describe('r2-13 gaps', () => {
    const ownerRow = (owner: unknown) => (args: { where: { id: string } }) =>
      Promise.resolve(args.where.id === 'u2' ? { id: 'u2' } : owner);

    it('resetAs skips the code check when the Owner own row is not found, and clears', async () => {
      const ctx = build();
      ctx.user.findFirst.mockImplementation(ownerRow(null));
      const check = vi.spyOn(ctx.service, 'checkCode');
      await ctx.service.resetAs(OWNER, 'u2', '123456', IP);
      expect(check).not.toHaveBeenCalled();
      expect(ctx.mfaEvent.create).toHaveBeenCalledWith({
        data: { userId: 'u2', actorId: 'u1', kind: 'RESET' },
      });
    });

    it('resetAs ignores a code from an Owner with no second factor and reserves no throttle slot', async () => {
      const ctx = build();
      ctx.user.findFirst.mockImplementation(ownerRow({ mfaEnabledAt: null }));
      const reserve = vi.spyOn(ctx.throttle, 'reserve');
      const check = vi.spyOn(ctx.service, 'checkCode');
      await ctx.service.resetAs(OWNER, 'u2', '123456', IP);
      expect(check).not.toHaveBeenCalled();
      expect(reserve).not.toHaveBeenCalled();
      expect(ctx.mfaEvent.create).toHaveBeenCalledWith({
        data: { userId: 'u2', actorId: 'u1', kind: 'RESET' },
      });
    });

    it('reset with an empty agency id applies no agency filter, like an omitted one', async () => {
      const ctx = build();
      ctx.user.findFirst.mockResolvedValue({ id: 'u2' });
      await ctx.service.reset('u2', 'owner1', '');
      expect(ctx.user.findFirst).toHaveBeenCalledWith({
        where: { id: 'u2', archivedAt: null },
        select: { id: true },
      });
    });

    it('lets the error of the clear write through when the row vanished, and writes no event', async () => {
      const ctx = build();
      ctx.user.findFirst.mockResolvedValue({ id: 'u2' });
      const gone = new Error('Record to update not found.');
      ctx.user.update.mockRejectedValue(gone);
      await expect(ctx.service.reset('u2', 'owner1')).rejects.toBe(gone);
      expect(ctx.mfaEvent.create).not.toHaveBeenCalled();
    });

    it('refuses a code whose step equals the stored last step and writes nothing', async () => {
      const ctx = build();
      const { secret, cipher } = await enrolled(ctx);
      ctx.user.updateMany.mockReset();
      const step = stepOf(NOW);
      ctx.user.findFirst.mockResolvedValue({
        mfaSecretEnc: cipher,
        mfaLastStep: step,
      });
      await expect(
        ctx.service.checkCode(USER, codeForStep(secret, step), IP, NOW),
      ).rejects.toThrow(WrongMfaCodeError);
      expect(ctx.user.updateMany).not.toHaveBeenCalled();
    });

    it('disableOwn with a right password and no factor on is a 400 on the code and clears nothing', async () => {
      const ctx = build();
      ctx.user.findFirst.mockResolvedValue(null);
      vi.spyOn(ctx.service, 'verifyPasswordOf').mockResolvedValue(true);
      const disable = vi.spyOn(ctx.service, 'disable');
      await expect(
        ctx.service.disableOwn(USER, 'right-pass', '123456', IP),
      ).rejects.toThrow(new BadRequestException('That code is not correct.'));
      expect(disable).not.toHaveBeenCalled();
      expect(ctx.user.update).not.toHaveBeenCalled();
    });

    it('status reads only the person by id and counts nothing for someone with no row', async () => {
      const ctx = build();
      ctx.user.findFirst.mockResolvedValue(null);
      await expect(
        ctx.service.status({ id: 'gone', role: 'RECRUITER' }),
      ).resolves.toEqual({
        enabled: false,
        required: false,
        recoveryCodesLeft: 0,
      });
      expect(ctx.mfaRecoveryCode.count).not.toHaveBeenCalled();
    });
  });
});
