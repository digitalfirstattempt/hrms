import type { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { AuthController } from './auth.controller.js';
import type { AuthService } from './auth.service.js';
import type { SessionUser } from './dto/session-user.response.js';
import { TooManyLoginAttemptsException } from './login-throttle.js';

const deepa: SessionUser = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'RECRUITER',
  reportsToId: null,
  platformAdmin: false,
};

const HTTP_DEV = { WEB_ORIGIN: 'http://localhost:3000' };
const HTTPS_SITE = { WEB_ORIGIN: 'https://app.example.com' };

function configWith(values: Record<string, string>): ConfigService {
  return {
    get: (key: string) => values[key],
    getOrThrow: (key: string) => {
      if (!(key in values)) throw new Error(`Missing ${key}`);
      return values[key];
    },
  } as unknown as ConfigService;
}

const req = {
  ip: '203.0.113.7',
  get: (name: string) => (name === 'user-agent' ? 'Test/1.0' : undefined),
  cookies: { fa_session: 'signed-token' },
} as unknown as Request;

describe('AuthController', () => {
  let login: ReturnType<typeof vi.fn>;
  let endSession: ReturnType<typeof vi.fn>;
  let cookie: ReturnType<typeof vi.fn>;
  let clearCookie: ReturnType<typeof vi.fn>;
  let setHeader: ReturnType<typeof vi.fn>;
  let res: Response;

  function controller(env: Record<string, string>) {
    const auth = { login, endSession } as unknown as AuthService;
    return new AuthController(auth, configWith(env));
  }

  beforeEach(() => {
    login = vi.fn();
    endSession = vi.fn().mockResolvedValue(undefined);
    cookie = vi.fn();
    clearCookie = vi.fn();
    setHeader = vi.fn();
    res = { cookie, clearCookie, setHeader } as unknown as Response;
  });

  it('login sets the session cookie, named for the web port, with the TTL in ms and returns the user only', async () => {
    login.mockResolvedValue({ user: deepa, token: 'signed-token' });

    const body = await controller({
      ...HTTP_DEV,
      JWT_EXPIRES_IN: '3600',
    }).login({ email: deepa.email, password: 'pw' }, req, res);

    expect(login).toHaveBeenCalledWith(
      deepa.email,
      'pw',
      { ip: '203.0.113.7', userAgent: 'Test/1.0' },
      undefined,
    );
    expect(body).toEqual(deepa);
    expect(cookie).toHaveBeenCalledWith('fa_session_3000', 'signed-token', {
      httpOnly: true,
      sameSite: 'lax',
      secure: false,
      path: '/',
      maxAge: 3_600_000,
    });
  });

  it('login marks the cookie Secure when WEB_ORIGIN is https', async () => {
    login.mockResolvedValue({ user: deepa, token: 't' });
    await controller({ ...HTTPS_SITE, JWT_EXPIRES_IN: '60' }).login(
      { email: deepa.email, password: 'pw' },
      req,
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
      controller({ ...HTTP_DEV, JWT_EXPIRES_IN: '60' }).login(
        { email: deepa.email, password: 'bad' },
        req,
        res,
      ),
    ).rejects.toThrow('Email or password is incorrect.');
    expect(cookie).not.toHaveBeenCalled();
    expect(setHeader).not.toHaveBeenCalled();
  });

  it('login sets Retry-After and rethrows the 429 when sign-ins are locked', async () => {
    const locked = new TooManyLoginAttemptsException(720);
    login.mockRejectedValue(locked);
    await expect(
      controller({ ...HTTP_DEV, JWT_EXPIRES_IN: '60' }).login(
        { email: deepa.email, password: 'pw' },
        req,
        res,
      ),
    ).rejects.toBe(locked);
    expect(setHeader).toHaveBeenCalledWith('Retry-After', '720');
    expect(cookie).not.toHaveBeenCalled();
  });

  it('logout ends the device session and clears the cookie with the same flags it was set with', async () => {
    await controller(HTTPS_SITE).logout(req, res);
    expect(endSession).toHaveBeenCalledWith('signed-token');
    expect(clearCookie).toHaveBeenCalledWith('fa_session', {
      httpOnly: true,
      sameSite: 'lax',
      secure: true,
      path: '/',
    });
  });

  it('me returns the session user', () => {
    expect(controller({}).me(deepa)).toEqual(deepa);
    // The data scope inputs are not part of the response (T-865, D-591).
    expect(
      controller({}).me({ ...deepa, recordScope: 'AGENCY', branch: 'Pune' }),
    ).toEqual(deepa);
  });
});
