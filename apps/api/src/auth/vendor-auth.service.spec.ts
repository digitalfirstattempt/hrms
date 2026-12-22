import {
  BadRequestException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  Clock,
  LoginThrottle,
  MAX_FAILURES_PER_EMAIL,
  TooManyLoginAttemptsException,
} from './login-throttle.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  PASSWORD_CHANGED_ELSEWHERE,
  SAME_PASSWORD,
  WRONG_CURRENT_PASSWORD,
  hashPassword,
  verifyPassword,
} from './password.js';
import { VendorAuthService } from './vendor-auth.service.js';

const UPDATED = new Date('2026-10-10T12:30:00.000Z');

const row = {
  id: '3b0d6c1e-5a44-4d0a-8f0a-6a1d2b3c4d5e',
  email: 'deepa@agency.example',
  isMain: true,
  updatedAt: UPDATED,
  vendor: {
    id: '0c9f7c1e-2b44-4d0a-8f0a-6a1d2b3c4d5e',
    agencyId: '00000000-0000-4000-8000-000000000001',
    code: 7,
    name: 'Deepa Staffing',
    contactName: 'Deepa',
    ownerId: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
    verificationStatus: 'APPROVED' as const,
    agency: { name: 'Kumar Staffing' },
  },
};

/** The session of `row`: the agency's name on its own (T-2508), never the relation. */
const { agency, ...ownVendor } = row.vendor;
const session = {
  ...ownVendor,
  agencyName: agency.name,
  email: row.email,
  userId: row.id,
  isMain: true,
};

describe('VendorAuthService', () => {
  const jwt = new JwtService({
    secret: 'unit-test-secret',
    signOptions: { expiresIn: 60 },
  });
  let findFirst: ReturnType<typeof vi.fn>;
  let findUnique: ReturnType<typeof vi.fn>;
  let update: ReturnType<typeof vi.fn>;
  let throttle: LoginThrottle;
  let service: VendorAuthService;
  const IP = '203.0.113.9';

  beforeEach(() => {
    findFirst = vi.fn();
    findUnique = vi.fn();
    update = vi.fn();
    const prisma = {
      vendorUser: { findFirst, findUnique, update },
    } as unknown as PrismaService;
    throttle = new LoginThrottle(new Clock());
    service = new VendorAuthService(prisma, jwt, throttle);
  });

  describe('login', () => {
    it('returns the vendor and a vendor-typed token that holds no password or staff id', async () => {
      findFirst.mockResolvedValue({
        ...row,
        passwordHash: await hashPassword('s3cret-pass'),
      });
      const { vendor, token } = await service.login(
        row.email,
        's3cret-pass',
        IP,
      );
      expect(vendor).toEqual(session);
      const payload = await jwt.verifyAsync<Record<string, unknown>>(token);
      expect(payload).toMatchObject({
        sub: row.id,
        typ: 'vendor',
        ver: UPDATED.getTime(),
      });
      expect(JSON.stringify(payload)).not.toContain(row.vendor.ownerId);
    });

    it('only looks up logins of active, non-archived vendors, by trimmed lower-case email', async () => {
      findFirst.mockResolvedValue(null);
      await expect(
        service.login(' Deepa@Agency.EXAMPLE ', 'x', IP),
      ).rejects.toThrow(UnauthorizedException);
      expect(findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            email: row.email,
            disabledAt: null,
            vendor: { archivedAt: null, status: 'ACTIVE' },
          },
        }),
      );
    });

    it('gives a wrong password and an unknown email the same 401', async () => {
      findFirst.mockResolvedValueOnce({
        ...row,
        passwordHash: await hashPassword('right'),
      });
      const wrong = await service
        .login(row.email, 'wrong', IP)
        .catch((e: unknown) => e);
      findFirst.mockResolvedValueOnce(null);
      const unknown = await service
        .login('nobody@agency.example', 'wrong', IP)
        .catch((e: unknown) => e);
      expect(wrong).toBeInstanceOf(UnauthorizedException);
      expect((wrong as UnauthorizedException).message).toBe(
        (unknown as UnauthorizedException).message,
      );
    });

    it('throttles failures under its own key, even for the right password', async () => {
      findFirst.mockResolvedValue({
        ...row,
        passwordHash: await hashPassword('right'),
      });
      for (let i = 0; i < MAX_FAILURES_PER_EMAIL; i += 1) {
        await expect(service.login(row.email, 'wrong', IP)).rejects.toThrow(
          UnauthorizedException,
        );
      }
      await expect(service.login(row.email, 'right', IP)).rejects.toThrow(
        TooManyLoginAttemptsException,
      );
      // A staff login with the same email is a different key.
      expect(() =>
        throttle.assertAllowed(row.email, '198.51.100.1'),
      ).not.toThrow();
    });
  });

  describe('parallel logins (T-709)', () => {
    it('lets at most 5 wrong-password logins for one email reach the database', async () => {
      let release!: (value: unknown) => void;
      const pending = new Promise((resolve) => {
        release = resolve;
      });
      findFirst.mockReturnValue(pending);

      const attempts = Array.from({ length: 20 }, () =>
        service.login(row.email, 'wrong', IP).catch((e: unknown) => e),
      );
      expect(findFirst).toHaveBeenCalledTimes(MAX_FAILURES_PER_EMAIL);

      release({ ...row, passwordHash: await hashPassword('right') });
      const results = await Promise.all(attempts);

      expect(findFirst).toHaveBeenCalledTimes(MAX_FAILURES_PER_EMAIL);
      expect(
        results.filter((r) => r instanceof UnauthorizedException),
      ).toHaveLength(MAX_FAILURES_PER_EMAIL);
      expect(
        results.filter((r) => r instanceof TooManyLoginAttemptsException),
      ).toHaveLength(15);
    });

    it('frees the reservation when the lookup throws', async () => {
      findFirst.mockRejectedValue(new Error('db down'));
      for (let i = 0; i < MAX_FAILURES_PER_EMAIL + 2; i += 1) {
        await expect(service.login(row.email, 'x', IP)).rejects.toThrow(
          'db down',
        );
      }
    });
  });

  describe('vendorFromToken', () => {
    it('loads the vendor of a valid vendor token', async () => {
      findFirst.mockResolvedValue(row);
      const token = await jwt.signAsync({
        sub: row.id,
        typ: 'vendor',
        ver: UPDATED.getTime(),
      });
      await expect(service.vendorFromToken(token)).resolves.toEqual(session);
    });

    it('refuses a staff token (no typ) without a lookup', async () => {
      const token = await jwt.signAsync({ sub: row.id });
      await expect(service.vendorFromToken(token)).resolves.toBeNull();
      expect(findFirst).not.toHaveBeenCalled();
    });

    it('refuses a token signed with another secret or expired', async () => {
      const forged = await new JwtService({ secret: 'other' }).signAsync({
        sub: row.id,
        typ: 'vendor',
        ver: UPDATED.getTime(),
      });
      await expect(service.vendorFromToken(forged)).resolves.toBeNull();
      const expired = await jwt.signAsync(
        { sub: row.id, typ: 'vendor', ver: UPDATED.getTime() },
        { expiresIn: -10 },
      );
      await expect(service.vendorFromToken(expired)).resolves.toBeNull();
      expect(findFirst).not.toHaveBeenCalled();
    });

    it('refuses a token issued before the last password reset', async () => {
      findFirst.mockResolvedValue({
        ...row,
        updatedAt: new Date(UPDATED.getTime() + 1000),
      });
      const token = await jwt.signAsync({
        sub: row.id,
        typ: 'vendor',
        ver: UPDATED.getTime(),
      });
      await expect(service.vendorFromToken(token)).resolves.toBeNull();
    });

    it('refuses when the vendor is no longer active', async () => {
      findFirst.mockResolvedValue(null);
      const token = await jwt.signAsync({
        sub: row.id,
        typ: 'vendor',
        ver: UPDATED.getTime(),
      });
      await expect(service.vendorFromToken(token)).resolves.toBeNull();
      expect(findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: row.id,
            disabledAt: null,
            vendor: { archivedAt: null, status: 'ACTIVE' },
          },
        }),
      );
    });
  });

  describe('changePassword (T-706)', () => {
    const vendor = session;
    const LATER = new Date(UPDATED.getTime() + 5000);

    it('hashes the new password, guards on the old hash and returns a token for the new version', async () => {
      const oldHash = await hashPassword('old-password');
      findUnique.mockResolvedValue({ id: row.id, passwordHash: oldHash });
      update.mockResolvedValue({ id: row.id, updatedAt: LATER });
      const token = await service.changePassword(
        vendor,
        'old-password',
        'new-password-1',
        IP,
      );
      const payload = await jwt.verifyAsync<Record<string, unknown>>(token);
      expect(payload).toMatchObject({
        sub: row.id,
        typ: 'vendor',
        ver: LATER.getTime(),
      });
      const call = update.mock.calls[0][0] as {
        where: { id: string; passwordHash: string };
        data: { passwordHash: string };
      };
      expect(call.where).toEqual({ id: row.id, passwordHash: oldHash });
      expect(call.data.passwordHash).not.toContain('new-password-1');
      await expect(
        verifyPassword(call.data.passwordHash, 'new-password-1'),
      ).resolves.toBe(true);
    });

    it('refuses a wrong current password and counts it against the throttle', async () => {
      findUnique.mockResolvedValue({
        id: row.id,
        passwordHash: await hashPassword('old-password'),
      });
      for (let i = 0; i < MAX_FAILURES_PER_EMAIL; i += 1) {
        await expect(
          service.changePassword(vendor, 'wrong', 'new-password-1', IP),
        ).rejects.toThrow(WRONG_CURRENT_PASSWORD);
      }
      await expect(
        service.changePassword(vendor, 'old-password', 'new-password-1', IP),
      ).rejects.toThrow(TooManyLoginAttemptsException);
      expect(update).not.toHaveBeenCalled();
    });

    it('refuses a new password equal to the current one', async () => {
      findUnique.mockResolvedValue({
        id: row.id,
        passwordHash: await hashPassword('old-password'),
      });
      await expect(
        service.changePassword(vendor, 'old-password', 'old-password', IP),
      ).rejects.toThrow(new BadRequestException(SAME_PASSWORD));
      expect(update).not.toHaveBeenCalled();
    });

    it('answers 409 when the password changed between the check and the write', async () => {
      findUnique.mockResolvedValue({
        id: row.id,
        passwordHash: await hashPassword('old-password'),
      });
      update.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('gone', {
          code: 'P2025',
          clientVersion: 'test',
        }),
      );
      await expect(
        service.changePassword(vendor, 'old-password', 'new-password-1', IP),
      ).rejects.toThrow(new ConflictException(PASSWORD_CHANGED_ELSEWHERE));
    });
  });
});
