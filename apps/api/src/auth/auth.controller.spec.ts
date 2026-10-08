import type { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { AuthController } from './auth.controller.js';
import type { AuthService } from './auth.service.js';
import type { SessionUser } from './dto/session-user.response.js';

const deepa: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'RECRUITER',
  reportsToId: null,
};

function configWith(values: Record<string, string>): ConfigService {
  return {
    get: (key: string) => values[key],
    getOrThrow: (key: string) => values[key],
  } as unknown as ConfigService;
}

describe('AuthController', () => {
  let login: ReturnType<typeof vi.fn>;
  let cookie: ReturnType<typeof vi.fn>;
  let clearCookie: ReturnType<typeof vi.fn>;
  let res: Response;

  function controller(env: Record<string, string>) {
    const auth = { login } as unknown as AuthService;
    return new AuthController(auth, configWith(env));
  }

  beforeEach(() => {
    login = vi.fn();
    cookie = vi.fn();
    clearCookie = vi.fn();
    res = { cookie, clearCookie } as unknown as Response;
  });

  it('login sets the session cookie with the TTL in ms and returns the user only', async () => {
    login.mockResolvedValue({ user: deepa, token: 'signed-token' });

    const body = await controller({ JWT_EXPIRES_IN: '3600' }).login(
      { email: deepa.email, password: 'pw' },
      res,
    );

    expect(login).toHaveBeenCalledWith(deepa.email, 'pw');
    expect(body).toEqual(deepa);
    expect(cookie).toHaveBeenCalledWith('fa_session', 'signed-token', {
      httpOnly: true,
      sameSite: 'lax',
      secure: false,
      path: '/',
      maxAge: 3_600_000,
    });
  });

  it('login marks the cookie Secure in production', async () => {
    login.mockResolvedValue({ user: deepa, token: 't' });
    await controller({ JWT_EXPIRES_IN: '60', NODE_ENV: 'production' }).login(
      { email: deepa.email, password: 'pw' },
      res,
    );
    expect(cookie).toHaveBeenCalledWith(
      'fa_session',
      't',
      expect.objectContaining({ secure: true, maxAge: 60_000 }),
    );
  });

  it('login sets no cookie when the credentials are rejected', async () => {
    login.mockRejectedValue(new Error('Email or password is incorrect.'));
    await expect(
      controller({ JWT_EXPIRES_IN: '60' }).login(
        { email: deepa.email, password: 'bad' },
        res,
      ),
    ).rejects.toThrow('Email or password is incorrect.');
    expect(cookie).not.toHaveBeenCalled();
  });

  it('logout clears the cookie with the same flags it was set with', () => {
    controller({ NODE_ENV: 'production' }).logout(res);
    expect(clearCookie).toHaveBeenCalledWith('fa_session', {
      httpOnly: true,
      sameSite: 'lax',
      secure: true,
      path: '/',
    });
  });

  it('me returns the session user', () => {
    expect(controller({}).me(deepa)).toBe(deepa);
  });
});
