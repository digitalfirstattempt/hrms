import type { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { AuthController } from './auth.controller.js';
import type { AuthService } from './auth.service.js';
import type { SessionUser } from './dto/session-user.response.js';
import { TooManyLoginAttemptsException } from './login-throttle.js';

const user = { id: 'u1', agencyId: 'ag', name: 'Deepa', email: 'd@x.test', role: 'RECRUITER', reportsToId: null, platformAdmin: false, recordScope: 'OWN' } as unknown as SessionUser;
const env = { WEB_ORIGIN: 'http://localhost:3000', JWT_EXPIRES_IN: '3600' } as Record<string, string>;
const config = { get: (k: string) => env[k], getOrThrow: (k: string) => env[k] } as unknown as ConfigService;
const req = { ip: '203.0.113.7', get: (n: string) => (n === 'user-agent' ? 'Test/1.0' : undefined) } as unknown as Request;
const bare = { get: () => undefined } as unknown as Request;

function setup() {
  const auth = { login: vi.fn(), changePassword: vi.fn() };
  const res = { cookie: vi.fn(), setHeader: vi.fn(), status: vi.fn() };
  return { controller: new AuthController(auth as unknown as AuthService, config), auth, res, asRes: res as unknown as Response };
}

describe('login', () => {
  it('answers 202 with the challenge and sets no cookie when a second factor is needed', async () => {
    const { controller, auth, res, asRes } = setup();
    auth.login.mockResolvedValue({ challenge: 'ch', enrolmentRequired: true });
    const out = await controller.login({ email: 'd@x.test', password: 'pw' } as never, req, asRes);
    expect(res.status).toHaveBeenCalledWith(202);
    expect(out).toEqual({ mfaRequired: true, challenge: 'ch', enrolmentRequired: true });
    expect(res.cookie).not.toHaveBeenCalled();
  });

  it('passes the typed agency code and the client address to the service, with empty values when the request has none', async () => {
    const { controller, auth, asRes } = setup();
    auth.login.mockResolvedValue({ user, token: 't' });
    await controller.login({ email: 'd@x.test', password: 'pw', agency: 'AGY-0002' } as never, req, asRes);
    expect(auth.login).toHaveBeenCalledWith('d@x.test', 'pw', { ip: '203.0.113.7', userAgent: 'Test/1.0' }, 'AGY-0002');
    await controller.login({ email: 'd@x.test', password: 'pw' } as never, bare, asRes);
    expect(auth.login.mock.calls[1][2]).toEqual({ ip: '', userAgent: '' });
  });

  it('a throttled sign-in gets Retry-After and no cookie, and the user is never returned with record-scope inputs', async () => {
    const { controller, auth, res, asRes } = setup();
    auth.login.mockRejectedValue(new TooManyLoginAttemptsException(90));
    await expect(controller.login({ email: 'd@x.test', password: 'pw' } as never, req, asRes)).rejects.toBeInstanceOf(TooManyLoginAttemptsException);
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '90');
    expect(res.cookie).not.toHaveBeenCalled();
    auth.login.mockResolvedValue({ user, token: 't' });
    const out = await controller.login({ email: 'd@x.test', password: 'pw' } as never, req, asRes);
    expect(out).not.toHaveProperty('recordScope');
  });
});

describe('changePassword', () => {
  it('sets a fresh cookie for this device, and sends the address and current password to the service', async () => {
    const { controller, auth, res, asRes } = setup();
    auth.changePassword.mockResolvedValue('fresh');
    await controller.changePassword(user, 'sid-1', { currentPassword: 'old', newPassword: 'new-password' } as never, req, asRes);
    expect(auth.changePassword).toHaveBeenCalledWith(user, 'sid-1', 'old', 'new-password', '203.0.113.7');
    expect(res.cookie).toHaveBeenCalledWith('fa_session_3000', 'fresh', expect.objectContaining({ httpOnly: true, sameSite: 'lax', maxAge: 3_600_000 }));
  });

  it('too many wrong current passwords get Retry-After and no new cookie; any other failure passes through', async () => {
    const { controller, auth, res, asRes } = setup();
    auth.changePassword.mockRejectedValue(new TooManyLoginAttemptsException(30));
    await expect(controller.changePassword(user, 'sid', { currentPassword: 'x', newPassword: 'y' } as never, bare, asRes)).rejects.toBeInstanceOf(TooManyLoginAttemptsException);
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '30');
    expect(auth.changePassword.mock.calls[0][4]).toBe('');
    expect(res.cookie).not.toHaveBeenCalled();
    auth.changePassword.mockRejectedValue(new Error('boom'));
    await expect(controller.changePassword(user, 'sid', { currentPassword: 'x', newPassword: 'y' } as never, req, asRes)).rejects.toThrow('boom');
    expect(res.setHeader).toHaveBeenCalledTimes(1);
  });
});
