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

  describe('second factor, agency code, password change and sign-out edges', () => {
    const env = { ...HTTP_DEV, JWT_EXPIRES_IN: '3600' };
    let status: ReturnType<typeof vi.fn>;
    let changePassword: ReturnType<typeof vi.fn>;

    function full() {
      const auth = {
        login,
        endSession,
        changePassword,
      } as unknown as AuthService;
      return new AuthController(auth, configWith(env));
    }

    beforeEach(() => {
      status = vi.fn();
      changePassword = vi.fn();
      res = { cookie, clearCookie, setHeader, status } as unknown as Response;
    });

    it('answers 202 with the challenge and sets no cookie when a second step is needed', async () => {
      login.mockResolvedValue({ challenge: 'chal', enrolmentRequired: true });
      const body = await full().login(
        { email: deepa.email, password: 'pw' },
        req,
        res,
      );
      expect(status).toHaveBeenCalledWith(202);
      expect(body).toEqual({
        mfaRequired: true,
        challenge: 'chal',
        enrolmentRequired: true,
      });
      expect(cookie).not.toHaveBeenCalled();
    });

    it('passes the typed agency code to the service and never answers 202 for a finished sign-in', async () => {
      login.mockResolvedValue({ user: deepa, token: 't' });
      await full().login(
        { email: deepa.email, password: 'pw', agency: 'AGY-0002' },
        req,
        res,
      );
      expect(login).toHaveBeenCalledWith(
        deepa.email,
        'pw',
        { ip: '203.0.113.7', userAgent: 'Test/1.0' },
        'AGY-0002',
      );
      expect(status).not.toHaveBeenCalled();
    });

    it('passes an empty ip and user agent when the request has none', async () => {
      login.mockResolvedValue({ user: deepa, token: 't' });
      const bare = {
        ip: undefined,
        get: () => undefined,
      } as unknown as Request;
      await full().login({ email: deepa.email, password: 'pw' }, bare, res);
      expect(login).toHaveBeenCalledWith(
        deepa.email,
        'pw',
        { ip: '', userAgent: '' },
        undefined,
      );
    });

    it('lets a 409 AGENCY_REQUIRED through with no cookie and no Retry-After', async () => {
      const conflict = new Error('agency required');
      login.mockRejectedValue(conflict);
      await expect(
        full().login({ email: deepa.email, password: 'pw' }, req, res),
      ).rejects.toBe(conflict);
      expect(setHeader).not.toHaveBeenCalled();
      expect(cookie).not.toHaveBeenCalled();
    });

    it('changes the password for the caller device and sets a fresh cookie', async () => {
      changePassword.mockResolvedValue('fresh-token');
      await expect(
        full().changePassword(
          deepa,
          'sid-1',
          { currentPassword: 'old-pass-1', newPassword: 'new-pass-1' },
          req,
          res,
        ),
      ).resolves.toBeUndefined();
      expect(changePassword).toHaveBeenCalledWith(
        deepa,
        'sid-1',
        'old-pass-1',
        'new-pass-1',
        '203.0.113.7',
      );
      expect(cookie).toHaveBeenCalledWith('fa_session_3000', 'fresh-token', {
        httpOnly: true,
        sameSite: 'lax',
        secure: false,
        path: '/',
        maxAge: 3_600_000,
      });
    });

    it('sets no cookie when the change is refused, and Retry-After when it is locked', async () => {
      const refused = new Error('wrong');
      changePassword.mockRejectedValueOnce(refused);
      await expect(
        full().changePassword(
          deepa,
          'sid-1',
          { currentPassword: 'x', newPassword: 'new-pass-1' },
          req,
          res,
        ),
      ).rejects.toBe(refused);
      expect(setHeader).not.toHaveBeenCalled();
      const locked = new TooManyLoginAttemptsException(300);
      changePassword.mockRejectedValueOnce(locked);
      await expect(
        full().changePassword(
          deepa,
          'sid-1',
          { currentPassword: 'x', newPassword: 'new-pass-1' },
          req,
          res,
        ),
      ).rejects.toBe(locked);
      expect(setHeader).toHaveBeenCalledWith('Retry-After', '300');
      expect(cookie).not.toHaveBeenCalled();
    });

    it('logout clears the cookie even when ending the session fails, and still reports the error', async () => {
      const failure = new Error('db down');
      endSession.mockRejectedValue(failure);
      const named = {
        cookies: { fa_session_3000: 'signed-token' },
      } as unknown as Request;
      await expect(full().logout(named, res)).rejects.toBe(failure);
      expect(clearCookie).toHaveBeenCalledWith(
        'fa_session_3000',
        expect.objectContaining({ httpOnly: true, path: '/' }),
      );
    });

    it('logout ignores a cookie that arrives as an array and still clears', async () => {
      const dup = {
        cookies: { fa_session_3000: ['a', 'b'] },
      } as unknown as Request;
      await full().logout(dup, res);
      expect(endSession).not.toHaveBeenCalled();
      expect(clearCookie).toHaveBeenCalledTimes(1);
    });

    it('logout reads the session cookie under the web-port name', async () => {
      const named = {
        cookies: { fa_session_3000: 'port-token' },
      } as unknown as Request;
      await full().logout(named, res);
      expect(endSession).toHaveBeenCalledWith('port-token');
    });

    it('login passes an empty agency string through as typed', async () => {
      login.mockResolvedValue({ user: deepa, token: 't' });
      await full().login(
        { email: deepa.email, password: 'pw', agency: '' },
        req,
        res,
      );
      expect(login).toHaveBeenCalledWith(
        deepa.email,
        'pw',
        { ip: '203.0.113.7', userAgent: 'Test/1.0' },
        '',
      );
      expect(cookie).toHaveBeenCalledTimes(1);
    });

    it('login returns no data scope inputs of the signed-in person', async () => {
      login.mockResolvedValue({
        user: { ...deepa, recordScope: 'AGENCY', branch: 'Pune' },
        token: 't',
      });
      const body = await full().login(
        { email: deepa.email, password: 'pw' },
        req,
        res,
      );
      expect(body).toEqual(deepa);
      expect(body).not.toHaveProperty('recordScope');
      expect(body).not.toHaveProperty('branch');
    });

    it('logout with no cookie only clears, and never touches the session service', async () => {
      const bare = { cookies: undefined } as unknown as Request;
      await full().logout(bare, res);
      expect(endSession).not.toHaveBeenCalled();
      expect(clearCookie).toHaveBeenCalledWith(
        'fa_session_3000',
        expect.objectContaining({ httpOnly: true }),
      );
    });
  });
});
