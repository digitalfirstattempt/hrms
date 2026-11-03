import type { ConfigService } from '@nestjs/config';
import { TooManyLoginAttemptsException } from './login-throttle.js';
import type { Request, Response } from 'express';
import { AUDIENCE_KEY } from './audience.decorator.js';
import { IS_PUBLIC } from './public.decorator.js';
import { VendorAuthController } from './vendor-auth.controller.js';
import type { VendorAuthService } from './vendor-auth.service.js';
import type { VendorSession } from './vendor-session.js';

const vendor: VendorSession = {
  id: '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed',
  code: 1042,
  name: 'Test Agency',
  contactName: 'Deepa',
  email: 'contact@agency.example',
  ownerId: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
};

/** The vendor as the portal sees it: the staff owner is never sent to the vendor. */
const vendorView = {
  id: vendor.id,
  code: vendor.code,
  name: vendor.name,
  contactName: vendor.contactName,
  email: vendor.email,
};

const HTTP_DEV = { WEB_ORIGIN: 'http://localhost:3000' };
const HTTPS_SITE = { WEB_ORIGIN: 'https://portal.example.com' };

function configWith(values: Record<string, string>): ConfigService {
  return {
    get: (key: string) => values[key],
    getOrThrow: (key: string) => {
      if (!(key in values)) throw new Error(`Missing ${key}`);
      return values[key];
    },
  } as unknown as ConfigService;
}

const req = { ip: '203.0.113.9' } as Request;

describe('VendorAuthController', () => {
  let login: ReturnType<typeof vi.fn>;
  let changePassword: ReturnType<typeof vi.fn>;
  let cookie: ReturnType<typeof vi.fn>;
  let clearCookie: ReturnType<typeof vi.fn>;
  let setHeader: ReturnType<typeof vi.fn>;
  let res: Response;

  function controller(env: Record<string, string>) {
    const auth = { login, changePassword } as unknown as VendorAuthService;
    return new VendorAuthController(auth, configWith(env));
  }

  beforeEach(() => {
    login = vi.fn();
    changePassword = vi.fn();
    cookie = vi.fn();
    clearCookie = vi.fn();
    setHeader = vi.fn();
    res = { cookie, clearCookie, setHeader } as unknown as Response;
  });

  it('login sets the vendor cookie, named for the web port, and returns the vendor without the owner', async () => {
    login.mockResolvedValue({ vendor, token: 'vendor-token' });

    const body = await controller({
      ...HTTP_DEV,
      JWT_EXPIRES_IN: '3600',
    }).login({ email: vendor.email, password: 'pw' }, req, res);

    expect(login).toHaveBeenCalledWith(vendor.email, 'pw', '203.0.113.9');
    expect(body).toEqual(vendorView);
    expect(body).not.toHaveProperty('ownerId');
    expect(cookie).toHaveBeenCalledWith(
      'fa_vendor_session_3000',
      'vendor-token',
      {
        httpOnly: true,
        sameSite: 'lax',
        secure: false,
        path: '/',
        maxAge: 3_600_000,
      },
    );
  });

  it('login marks the vendor cookie Secure when WEB_ORIGIN is https', async () => {
    login.mockResolvedValue({ vendor, token: 't' });

    await controller({ ...HTTPS_SITE, JWT_EXPIRES_IN: '60' }).login(
      { email: vendor.email, password: 'pw' },
      req,
      res,
    );

    expect(cookie).toHaveBeenCalledWith(
      'fa_vendor_session',
      't',
      expect.objectContaining({ secure: true, maxAge: 60_000 }),
    );
  });

  it('login passes an empty IP to the service when the request carries none', async () => {
    login.mockResolvedValue({ vendor, token: 't' });

    await controller({ ...HTTP_DEV, JWT_EXPIRES_IN: '60' }).login(
      { email: vendor.email, password: 'pw' },
      {} as Request,
      res,
    );

    expect(login).toHaveBeenCalledWith(vendor.email, 'pw', '');
  });

  it('login sets no cookie and rethrows when the credentials are rejected', async () => {
    const error = new Error('Email or password is incorrect.');
    login.mockRejectedValue(error);

    await expect(
      controller({ ...HTTP_DEV, JWT_EXPIRES_IN: '60' }).login(
        { email: vendor.email, password: 'bad' },
        req,
        res,
      ),
    ).rejects.toBe(error);
    expect(cookie).not.toHaveBeenCalled();
    expect(setHeader).not.toHaveBeenCalled();
  });

  it('login sets Retry-After and rethrows the 429 when sign-ins are locked', async () => {
    const locked = new TooManyLoginAttemptsException(540);
    login.mockRejectedValue(locked);

    await expect(
      controller({ ...HTTP_DEV, JWT_EXPIRES_IN: '60' }).login(
        { email: vendor.email, password: 'pw' },
        req,
        res,
      ),
    ).rejects.toBe(locked);
    expect(setHeader).toHaveBeenCalledWith('Retry-After', '540');
    expect(cookie).not.toHaveBeenCalled();
  });

  it('changePassword sets a fresh cookie for the new token and returns nothing', async () => {
    changePassword.mockResolvedValue('fresh-token');

    const result = await controller({
      ...HTTP_DEV,
      JWT_EXPIRES_IN: '120',
    }).changePassword(
      vendor,
      { currentPassword: 'old-pass', newPassword: 'new-pass-1' },
      req,
      res,
    );

    expect(result).toBeUndefined();
    expect(changePassword).toHaveBeenCalledWith(
      vendor,
      'old-pass',
      'new-pass-1',
      '203.0.113.9',
    );
    expect(cookie).toHaveBeenCalledWith(
      'fa_vendor_session_3000',
      'fresh-token',
      expect.objectContaining({ httpOnly: true, maxAge: 120_000 }),
    );
    expect(setHeader).not.toHaveBeenCalled();
  });

  it('changePassword passes an empty IP when the request carries none', async () => {
    changePassword.mockResolvedValue('t');

    await controller({ ...HTTP_DEV, JWT_EXPIRES_IN: '60' }).changePassword(
      vendor,
      { currentPassword: 'a', newPassword: 'bbbbbbbb' },
      {} as Request,
      res,
    );

    expect(changePassword).toHaveBeenCalledWith(
      vendor,
      'a',
      'bbbbbbbb',
      '',
    );
  });

  it('changePassword sets Retry-After and rethrows when wrong passwords are throttled', async () => {
    const locked = new TooManyLoginAttemptsException(900);
    changePassword.mockRejectedValue(locked);

    await expect(
      controller({ ...HTTP_DEV, JWT_EXPIRES_IN: '60' }).changePassword(
        vendor,
        { currentPassword: 'wrong', newPassword: 'bbbbbbbb' },
        req,
        res,
      ),
    ).rejects.toBe(locked);
    expect(setHeader).toHaveBeenCalledWith('Retry-After', '900');
    expect(cookie).not.toHaveBeenCalled();
  });

  it('changePassword rethrows other errors without a header or a cookie', async () => {
    const error = new Error('Wrong current password.');
    changePassword.mockRejectedValue(error);

    await expect(
      controller({ ...HTTP_DEV, JWT_EXPIRES_IN: '60' }).changePassword(
        vendor,
        { currentPassword: 'wrong', newPassword: 'bbbbbbbb' },
        req,
        res,
      ),
    ).rejects.toBe(error);
    expect(setHeader).not.toHaveBeenCalled();
    expect(cookie).not.toHaveBeenCalled();
  });

  it('logout clears the vendor cookie with the same flags it was set with', () => {
    controller(HTTPS_SITE).logout(res);

    expect(clearCookie).toHaveBeenCalledWith('fa_vendor_session', {
      httpOnly: true,
      sameSite: 'lax',
      secure: true,
      path: '/',
    });
  });

  it('me returns the signed-in vendor without the owner', () => {
    expect(controller({}).me(vendor)).toEqual(vendorView);
  });

  it('marks the controller as the vendor portal and login and logout as public', () => {
    expect(Reflect.getMetadata(AUDIENCE_KEY, VendorAuthController)).toBe(
      'vendor',
    );
    expect(
      Reflect.getMetadata(IS_PUBLIC, VendorAuthController.prototype.login),
    ).toBe(true);
    expect(
      Reflect.getMetadata(IS_PUBLIC, VendorAuthController.prototype.logout),
    ).toBe(true);
    expect(
      Reflect.getMetadata(IS_PUBLIC, VendorAuthController.prototype.changePassword),
    ).toBeUndefined();
  });
});
