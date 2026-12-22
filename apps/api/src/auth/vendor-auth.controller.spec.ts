import {
  BadRequestException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { AUDIENCE_KEY, VENDOR_SEAT_ALLOWED_KEY } from './audience.decorator.js';
import { TooManyLoginAttemptsException } from './login-throttle.js';
import { IS_PUBLIC } from './public.decorator.js';
import { ALLOW_WHEN_LAPSED } from '../subscriptions/agency-access.js';
import { VendorAuthController } from './vendor-auth.controller.js';
import type { VendorAuthService } from './vendor-auth.service.js';
import type { VendorSession } from './vendor-session.js';

const env: Record<string, string> = {
  WEB_ORIGIN: 'https://app.example.com',
  JWT_EXPIRES_IN: '600',
};
const config = {
  getOrThrow: (key: string) => {
    if (!(key in env)) throw new Error(`Missing ${key}`);
    return env[key];
  },
} as unknown as ConfigService;

const vendor = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  agencyId: '00000000-0000-4000-8000-000000000001',
  code: 7,
  name: 'Deepa Staffing',
  contactName: 'Deepa',
  email: 'deepa@vendor.example.com',
  isMain: true,
  agencyName: 'Kumar Staffing',
  passwordHash: 'x',
  tokenVersion: 3,
} as unknown as VendorSession;

const EXPECTED_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'lax',
  secure: true,
  path: '/',
};

const request = (ip: string | null = '203.0.113.7') =>
  ({ ip: ip ?? undefined }) as unknown as Request;

describe('VendorAuthController', () => {
  let auth: {
    login: ReturnType<typeof vi.fn>;
    changePassword: ReturnType<typeof vi.fn>;
  };
  let cookie: ReturnType<typeof vi.fn>;
  let clearCookie: ReturnType<typeof vi.fn>;
  let setHeader: ReturnType<typeof vi.fn>;
  let res: Response;
  let controller: VendorAuthController;

  beforeEach(() => {
    auth = { login: vi.fn(), changePassword: vi.fn() };
    cookie = vi.fn();
    clearCookie = vi.fn();
    setHeader = vi.fn();
    res = { cookie, clearCookie, setHeader } as unknown as Response;
    controller = new VendorAuthController(
      auth as unknown as VendorAuthService,
      config,
    );
  });

  describe('login', () => {
    it('sets the vendor cookie with the TTL as maxAge and returns only the public vendor fields', async () => {
      auth.login.mockResolvedValue({ token: 'V', vendor });
      const body = await controller.login(
        { email: vendor.email, password: 'pw' },
        request(),
        res,
      );
      expect(cookie).toHaveBeenCalledWith('fa_vendor_session', 'V', {
        ...EXPECTED_COOKIE_OPTIONS,
        maxAge: 600_000,
      });
      expect(Object.keys(body).sort()).toEqual([
        'agencyName',
        'code',
        'contactName',
        'email',
        'id',
        'isMain',
        'name',
      ]);
      expect(body).toEqual({
        id: vendor.id,
        code: 7,
        agencyName: 'Kumar Staffing',
        name: 'Deepa Staffing',
        contactName: 'Deepa',
        email: vendor.email,
        isMain: true,
      });
    });

    it('passes the email, password and ip, with an empty ip when the request has none', async () => {
      auth.login.mockResolvedValue({ token: 'V', vendor });
      await controller.login(
        { email: vendor.email, password: 'pw' },
        request(),
        res,
      );
      expect(auth.login).toHaveBeenLastCalledWith(
        vendor.email,
        'pw',
        '203.0.113.7',
      );
      await controller.login(
        { email: vendor.email, password: 'pw' },
        request(null),
        res,
      );
      expect(auth.login).toHaveBeenLastCalledWith(vendor.email, 'pw', '');
    });

    it('sets Retry-After from the error, no cookie, and rethrows the 429', async () => {
      const locked = new TooManyLoginAttemptsException(90);
      auth.login.mockRejectedValue(locked);
      await expect(
        controller.login(
          { email: vendor.email, password: 'pw' },
          request(),
          res,
        ),
      ).rejects.toBe(locked);
      expect(setHeader).toHaveBeenCalledWith('Retry-After', '90');
      expect(cookie).not.toHaveBeenCalled();
    });

    it('rethrows a wrong password (401) with no header and no cookie', async () => {
      const wrong = new UnauthorizedException(
        'Email or password is incorrect.',
      );
      auth.login.mockRejectedValue(wrong);
      await expect(
        controller.login(
          { email: vendor.email, password: 'no' },
          request(),
          res,
        ),
      ).rejects.toBe(wrong);
      expect(setHeader).not.toHaveBeenCalled();
      expect(cookie).not.toHaveBeenCalled();
    });
  });

  describe('login edges', () => {
    it('rethrows a non-throttle error with no cookie and no header', async () => {
      const boom = new Error('db down');
      auth.login.mockRejectedValue(boom);
      await expect(
        controller.login(
          { email: vendor.email, password: 'pw' },
          request(),
          res,
        ),
      ).rejects.toBe(boom);
      expect(cookie).not.toHaveBeenCalled();
      expect(setHeader).not.toHaveBeenCalled();
    });

    it('writes a zero wait as the string 0 in Retry-After', async () => {
      const locked = new TooManyLoginAttemptsException(0);
      auth.login.mockRejectedValue(locked);
      await expect(
        controller.login(
          { email: vendor.email, password: 'pw' },
          request(),
          res,
        ),
      ).rejects.toBe(locked);
      expect(setHeader).toHaveBeenCalledWith('Retry-After', '0');
    });
  });

  describe('changePassword', () => {
    const body = { currentPassword: 'old-pass-1', newPassword: 'new-pass-1' };

    it('sets a fresh vendor cookie with the new token and answers nothing', async () => {
      auth.changePassword.mockResolvedValue('T2');
      await expect(
        controller.changePassword(vendor, body, request(), res),
      ).resolves.toBeUndefined();
      expect(auth.changePassword).toHaveBeenCalledWith(
        vendor,
        'old-pass-1',
        'new-pass-1',
        '203.0.113.7',
      );
      expect(cookie).toHaveBeenCalledWith('fa_vendor_session', 'T2', {
        ...EXPECTED_COOKIE_OPTIONS,
        maxAge: 600_000,
      });
    });

    it('passes an empty ip when the request has none', async () => {
      auth.changePassword.mockResolvedValue('T2');
      await controller.changePassword(vendor, body, request(null), res);
      expect(auth.changePassword).toHaveBeenCalledWith(
        vendor,
        'old-pass-1',
        'new-pass-1',
        '',
      );
    });

    it('sets no cookie for a wrong current password (400)', async () => {
      const wrong = new BadRequestException(
        'Your current password is incorrect.',
      );
      auth.changePassword.mockRejectedValue(wrong);
      await expect(
        controller.changePassword(vendor, body, request(), res),
      ).rejects.toBe(wrong);
      expect(cookie).not.toHaveBeenCalled();
      expect(setHeader).not.toHaveBeenCalled();
    });

    it('sets Retry-After and rethrows the 429 over the throttle', async () => {
      const locked = new TooManyLoginAttemptsException(15);
      auth.changePassword.mockRejectedValue(locked);
      await expect(
        controller.changePassword(vendor, body, request(), res),
      ).rejects.toBe(locked);
      expect(setHeader).toHaveBeenCalledWith('Retry-After', '15');
      expect(cookie).not.toHaveBeenCalled();
    });

    it('passes the 409 of a concurrent change through with no cookie', async () => {
      const conflict = new ConflictException('Changed elsewhere.');
      auth.changePassword.mockRejectedValue(conflict);
      await expect(
        controller.changePassword(vendor, body, request(), res),
      ).rejects.toBe(conflict);
      expect(cookie).not.toHaveBeenCalled();
    });
  });

  describe('logout and me', () => {
    it('logout clears the vendor cookie with the flags it was set with and calls no service', () => {
      expect(controller.logout(res)).toBeUndefined();
      expect(clearCookie).toHaveBeenCalledWith(
        'fa_vendor_session',
        EXPECTED_COOKIE_OPTIONS,
      );
      expect(auth.login).not.toHaveBeenCalled();
      expect(auth.changePassword).not.toHaveBeenCalled();
    });

    it('me returns only the public fields of the signed-in vendor', () => {
      const body = controller.me(vendor);
      expect(body).toEqual({
        id: vendor.id,
        code: 7,
        name: 'Deepa Staffing',
        contactName: 'Deepa',
        email: vendor.email,
        isMain: true,
        agencyName: 'Kumar Staffing',
      });
      expect(body).not.toHaveProperty('passwordHash');
      expect(body).not.toHaveProperty('tokenVersion');
      expect(body).not.toHaveProperty('agencyId');
    });
  });

  describe('route metadata', () => {
    const proto = VendorAuthController.prototype;
    const meta = (key: string, target: object) =>
      Reflect.getMetadata(key, target) as unknown;

    it('marks the controller as vendor portal, seat allowed and open when lapsed', () => {
      expect(meta(AUDIENCE_KEY, VendorAuthController)).toBe('vendor');
      expect(meta(VENDOR_SEAT_ALLOWED_KEY, VendorAuthController)).toBe(true);
      expect(meta(ALLOW_WHEN_LAPSED, VendorAuthController)).toBe(true);
    });

    it('is public only for login and logout', () => {
      expect(meta(IS_PUBLIC, proto.login)).toBe(true);
      expect(meta(IS_PUBLIC, proto.logout)).toBe(true);
      expect(meta(IS_PUBLIC, proto.changePassword)).toBeUndefined();
      expect(meta(IS_PUBLIC, proto.me)).toBeUndefined();
    });
  });
});
