import { UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { TooManyLoginAttemptsException } from './login-throttle.js';
import type { VendorAuthService } from './vendor-auth.service.js';
import { VendorAuthController } from './vendor-auth.controller.js';
import type { VendorSession } from './vendor-session.js';

const vendor = {
  id: 'v1', code: 4, name: 'Vend One', contactName: 'Deepa', email: 'deepa@vend.test', isMain: true,
  userId: 'vu1', agencyId: 'ag-1', ownerId: 'o1', verificationStatus: 'APPROVED', secret: 'x',
} as unknown as VendorSession;

const HTTP_DEV = { WEB_ORIGIN: 'http://localhost:3000', JWT_EXPIRES_IN: '3600' };
const HTTPS_SITE = { WEB_ORIGIN: 'https://app.example.com', JWT_EXPIRES_IN: '3600' };

const configWith = (values: Record<string, string>) =>
  ({
    get: (key: string) => values[key],
    getOrThrow: (key: string) => {
      if (!(key in values)) throw new Error(`Missing ${key}`);
      return values[key];
    },
  }) as unknown as ConfigService;

const req = { ip: '203.0.113.7' } as unknown as Request;

function setup(env: Record<string, string> = HTTP_DEV) {
  const auth = { login: vi.fn(), changePassword: vi.fn() };
  const res = { cookie: vi.fn(), clearCookie: vi.fn(), setHeader: vi.fn() };
  const controller = new VendorAuthController(auth as unknown as VendorAuthService, configWith(env));
  return { controller, auth, res, asRes: res as unknown as Response };
}

describe('VendorAuthController.login', () => {
  it('sets the vendor cookie (named for the web port, httpOnly, lax) and returns the vendor without the token', async () => {
    const { controller, auth, res, asRes } = setup();
    auth.login.mockResolvedValue({ vendor, token: 'signed' });
    const body = await controller.login({ email: 'deepa@vend.test', password: 'pw' } as never, req, asRes);
    expect(auth.login).toHaveBeenCalledWith('deepa@vend.test', 'pw', '203.0.113.7');
    expect(res.cookie).toHaveBeenCalledWith('fa_vendor_session_3000', 'signed', {
      httpOnly: true, sameSite: 'lax', secure: false, path: '/', maxAge: 3_600_000,
    });
    expect(body).toEqual({ id: 'v1', code: 4, name: 'Vend One', contactName: 'Deepa', email: 'deepa@vend.test', isMain: true });
    expect(JSON.stringify(body)).not.toContain('signed');
  });

  it('marks the cookie Secure on an https site and uses the plain name without a port', async () => {
    const { controller, auth, res, asRes } = setup(HTTPS_SITE);
    auth.login.mockResolvedValue({ vendor, token: 'signed' });
    await controller.login({ email: 'a@b.test', password: 'pw' } as never, req, asRes);
    expect(res.cookie.mock.calls[0][0]).toBe('fa_vendor_session');
    expect(res.cookie.mock.calls[0][2]).toMatchObject({ secure: true });
  });

  it('uses an empty client address when the request has none', async () => {
    const { controller, auth, asRes } = setup();
    auth.login.mockResolvedValue({ vendor, token: 't' });
    await controller.login({ email: 'a@b.test', password: 'pw' } as never, {} as Request, asRes);
    expect(auth.login.mock.calls[0][2]).toBe('');
  });

  it('answers a throttled sign-in with Retry-After and sets no cookie', async () => {
    const { controller, auth, res, asRes } = setup();
    auth.login.mockRejectedValue(new TooManyLoginAttemptsException(120));
    await expect(controller.login({ email: 'a@b.test', password: 'pw' } as never, req, asRes)).rejects.toBeInstanceOf(TooManyLoginAttemptsException);
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '120');
    expect(res.cookie).not.toHaveBeenCalled();
  });

  it('rethrows a wrong password without a Retry-After header or a cookie', async () => {
    const { controller, auth, res, asRes } = setup();
    auth.login.mockRejectedValue(new UnauthorizedException());
    await expect(controller.login({ email: 'a@b.test', password: 'pw' } as never, req, asRes)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(res.setHeader).not.toHaveBeenCalled();
    expect(res.cookie).not.toHaveBeenCalled();
  });
});

describe('VendorAuthController.changePassword', () => {
  it('sets a fresh cookie so the caller stays signed in while other sessions end', async () => {
    const { controller, auth, res, asRes } = setup();
    auth.changePassword.mockResolvedValue('fresh-token');
    await controller.changePassword(vendor, { currentPassword: 'old', newPassword: 'new-password' } as never, req, asRes);
    expect(auth.changePassword).toHaveBeenCalledWith(vendor, 'old', 'new-password', '203.0.113.7');
    expect(res.cookie).toHaveBeenCalledWith('fa_vendor_session_3000', 'fresh-token', expect.objectContaining({ httpOnly: true, maxAge: 3_600_000 }));
  });

  it('answers too many wrong current passwords with Retry-After and no new cookie', async () => {
    const { controller, auth, res, asRes } = setup();
    auth.changePassword.mockRejectedValue(new TooManyLoginAttemptsException(60));
    await expect(
      controller.changePassword(vendor, { currentPassword: 'x', newPassword: 'y' } as never, {} as Request, asRes),
    ).rejects.toBeInstanceOf(TooManyLoginAttemptsException);
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '60');
    expect(res.cookie).not.toHaveBeenCalled();
    expect(auth.changePassword.mock.calls[0][3]).toBe('');
  });

  it('rethrows any other failure untouched', async () => {
    const { controller, auth, res, asRes } = setup();
    auth.changePassword.mockRejectedValue(new Error('boom'));
    await expect(controller.changePassword(vendor, { currentPassword: 'x', newPassword: 'y' } as never, req, asRes)).rejects.toThrow('boom');
    expect(res.setHeader).not.toHaveBeenCalled();
  });
});

describe('VendorAuthController.logout and me', () => {
  it('clears the vendor cookie with the same flags it was set with', () => {
    const { controller, res, asRes } = setup(HTTPS_SITE);
    controller.logout(asRes);
    expect(res.clearCookie).toHaveBeenCalledWith('fa_vendor_session', { httpOnly: true, sameSite: 'lax', secure: true, path: '/' });
  });

  it('shows the signed-in vendor with no internal fields', () => {
    const { controller } = setup();
    const out = controller.me(vendor);
    expect(out).toEqual({ id: 'v1', code: 4, name: 'Vend One', contactName: 'Deepa', email: 'deepa@vend.test', isMain: true });
    expect(out).not.toHaveProperty('userId');
    expect(out).not.toHaveProperty('agencyId');
  });
});
