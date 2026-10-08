import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuthService } from './auth.service.js';
import { hashPassword } from './password.js';

const deepa = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'RECRUITER' as const,
  reportsToId: null,
};

describe('AuthService', () => {
  const jwt = new JwtService({
    secret: 'unit-test-secret',
    signOptions: { expiresIn: 60 },
  });
  let findFirst: ReturnType<typeof vi.fn>;
  let service: AuthService;

  beforeEach(() => {
    findFirst = vi.fn();
    const prisma = { user: { findFirst } } as unknown as PrismaService;
    service = new AuthService(prisma, jwt);
  });

  describe('login', () => {
    it('returns the user without the hash and a token holding only the user id', async () => {
      findFirst.mockResolvedValue({
        ...deepa,
        passwordHash: await hashPassword('s3cret-pass'),
      });

      const { user, token } = await service.login(deepa.email, 's3cret-pass');

      expect(user).toEqual(deepa);
      const { sub, ...rest } =
        await jwt.verifyAsync<Record<string, unknown>>(token);
      expect(sub).toBe(deepa.id);
      expect(Object.keys(rest).sort()).toEqual(['exp', 'iat']);
    });

    it('only looks up active users', async () => {
      findFirst.mockResolvedValue(null);
      await expect(service.login(deepa.email, 'x')).rejects.toThrow(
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
      await expect(service.login('Deepa@Example.COM ', 'x')).rejects.toThrow(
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
        ...deepa,
        passwordHash: await hashPassword('right'),
      });
      const wrongPassword = service.login(deepa.email, 'wrong');
      await expect(wrongPassword).rejects.toThrow(
        'Email or password is incorrect.',
      );

      findFirst.mockResolvedValueOnce(null);
      const unknownEmail = service.login('nobody@example.com', 'wrong');
      await expect(unknownEmail).rejects.toThrow(
        'Email or password is incorrect.',
      );
    });
  });

  describe('userFromToken', () => {
    it('loads the user named by a valid token from the database', async () => {
      findFirst.mockResolvedValue(deepa);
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
  });
});
