import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  Clock,
  LoginThrottle,
  MAX_FAILURES_PER_EMAIL,
  TooManyLoginAttemptsException,
} from './login-throttle.js';
import { hashPassword } from './password.js';
import { VendorAuthService } from './vendor-auth.service.js';

const UPDATED = new Date('2026-10-10T12:30:00.000Z');

const row = {
  id: '3b0d6c1e-5a44-4d0a-8f0a-6a1d2b3c4d5e',
  email: 'deepa@agency.example',
  updatedAt: UPDATED,
  vendor: {
    id: '0c9f7c1e-2b44-4d0a-8f0a-6a1d2b3c4d5e',
    code: 7,
    name: 'Deepa Staffing',
    contactName: 'Deepa',
    ownerId: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  },
};

describe('VendorAuthService', () => {
  const jwt = new JwtService({
    secret: 'unit-test-secret',
    signOptions: { expiresIn: 60 },
  });
  let findFirst: ReturnType<typeof vi.fn>;
  let throttle: LoginThrottle;
  let service: VendorAuthService;
  const IP = '203.0.113.9';

  beforeEach(() => {
    findFirst = vi.fn();
    const prisma = { vendorUser: { findFirst } } as unknown as PrismaService;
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
      expect(vendor).toEqual({ ...row.vendor, email: row.email });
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
      await expect(service.vendorFromToken(token)).resolves.toEqual({
        ...row.vendor,
        email: row.email,
      });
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
            vendor: { archivedAt: null, status: 'ACTIVE' },
          },
        }),
      );
    });
  });
});
