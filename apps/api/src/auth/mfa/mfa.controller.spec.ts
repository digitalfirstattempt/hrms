import { BadRequestException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import type { AuthService } from '../auth.service.js';
import type { SessionUser } from '../dto/session-user.response.js';
import { TooManyLoginAttemptsException } from '../login-throttle.js';
import type { MfaService } from './mfa.service.js';
import { MfaController } from './mfa.controller.js';

const deepa = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e', agencyId: 'ag-1', name: 'Deepa', email: 'deepa@x.test', role: 'RECRUITER',
  reportsToId: null, platformAdmin: false, recordScope: 'OWN', branch: 'Pune',
} as unknown as SessionUser;
const OTHER = '11111111-1111-4111-8111-111111111111';

const configWith = (values: Record<string, string>) =>
  ({
    get: (key: string) => values[key],
    getOrThrow: (key: string) => {
      if (!(key in values)) throw new Error(`Missing ${key}`);
      return values[key];
    },
  }) as unknown as ConfigService;

const ENV = { WEB_ORIGIN: 'http://localhost:3000', JWT_EXPIRES_IN: '3600' };
const req = { ip: '203.0.113.7', get: (n: string) => (n === 'user-agent' ? 'Test/1.0' : undefined) } as unknown as Request;
const bare = { get: () => undefined } as unknown as Request;

function setup() {
  const mfa = {
    status: vi.fn(), beginEnrolment: vi.fn(), enableOwn: vi.fn(), renewOwn: vi.fn(), disableOwn: vi.fn(), resetAs: vi.fn(),
  };
  const auth = { verifyMfa: vi.fn(), startMfaEnrolment: vi.fn(), confirmMfaEnrolment: vi.fn() };
  const res = { cookie: vi.fn(), setHeader: vi.fn() };
  const controller = new MfaController(mfa as unknown as MfaService, auth as unknown as AuthService, configWith(ENV));
  return { controller, mfa, auth, res, asRes: res as unknown as Response };
}

describe('sign-in steps', () => {
  it('verify finishes the sign-in: sets the cookie, returns the user without the record-scope inputs', async () => {
    const { controller, auth, res, asRes } = setup();
    auth.verifyMfa.mockResolvedValue({ user: deepa, token: 'signed' });
    const out = await controller.verify({ challenge: 'ch', code: '123456' } as never, req, asRes);
    expect(auth.verifyMfa).toHaveBeenCalledWith('ch', '123456', { ip: '203.0.113.7', userAgent: 'Test/1.0' });
    expect(res.cookie).toHaveBeenCalledWith('fa_session_3000', 'signed', expect.objectContaining({ httpOnly: true, sameSite: 'lax', maxAge: 3_600_000 }));
    expect(out).not.toHaveProperty('recordScope');
    expect(out).not.toHaveProperty('branch');
    expect(out).toMatchObject({ id: deepa.id, role: 'RECRUITER' });
  });

  it('uses empty client details when the request has none', async () => {
    const { controller, auth, asRes } = setup();
    auth.verifyMfa.mockResolvedValue({ user: deepa, token: 't' });
    await controller.verify({ challenge: 'ch', code: '1' } as never, bare, asRes);
    expect(auth.verifyMfa.mock.calls[0][2]).toEqual({ ip: '', userAgent: '' });
  });

  it('a wrong code that is throttled gets Retry-After and no cookie', async () => {
    const { controller, auth, res, asRes } = setup();
    auth.verifyMfa.mockRejectedValue(new TooManyLoginAttemptsException(300));
    await expect(controller.verify({ challenge: 'ch', code: '1' } as never, req, asRes)).rejects.toBeInstanceOf(TooManyLoginAttemptsException);
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '300');
    expect(res.cookie).not.toHaveBeenCalled();
  });

  it('another error passes through with no Retry-After header', async () => {
    const { controller, auth, res, asRes } = setup();
    auth.verifyMfa.mockRejectedValue(new Error('nope'));
    await expect(controller.verify({ challenge: 'ch', code: '1' } as never, req, asRes)).rejects.toThrow('nope');
    expect(res.setHeader).not.toHaveBeenCalled();
  });

  it('enrol start gives the secret for a challenge and counts refusals on the throttle', async () => {
    const { controller, auth, res, asRes } = setup();
    auth.startMfaEnrolment.mockResolvedValue({ secret: 's' });
    expect(await controller.startEnrol({ challenge: 'ch' } as never, req, asRes)).toEqual({ secret: 's' });
    expect(auth.startMfaEnrolment).toHaveBeenCalledWith('ch', '203.0.113.7');
    await controller.startEnrol({ challenge: 'ch' } as never, bare, asRes);
    expect(auth.startMfaEnrolment.mock.calls[1][1]).toBe('');
    auth.startMfaEnrolment.mockRejectedValue(new TooManyLoginAttemptsException(60));
    await expect(controller.startEnrol({ challenge: 'ch' } as never, req, asRes)).rejects.toBeInstanceOf(TooManyLoginAttemptsException);
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '60');
  });

  it('enrol confirm finishes the sign-in, sets the cookie and shows the recovery codes once', async () => {
    const { controller, auth, res, asRes } = setup();
    auth.confirmMfaEnrolment.mockResolvedValue({ user: deepa, token: 'signed', recoveryCodes: ['aaa', 'bbb'] });
    const out = await controller.confirmEnrol({ challenge: 'ch', code: '123456' } as never, req, asRes);
    expect(res.cookie).toHaveBeenCalledWith('fa_session_3000', 'signed', expect.any(Object));
    expect(out.recoveryCodes).toEqual(['aaa', 'bbb']);
    expect(out.user).not.toHaveProperty('recordScope');
  });
});

describe('signed-in steps', () => {
  it('status and setup are the caller own', async () => {
    const { controller, mfa } = setup();
    mfa.status.mockResolvedValue({ enabled: false });
    mfa.beginEnrolment.mockResolvedValue({ secret: 's' });
    expect(await controller.status(deepa)).toEqual({ enabled: false });
    expect(await controller.setup(deepa)).toEqual({ secret: 's' });
    expect(mfa.status).toHaveBeenCalledWith(deepa);
  });

  it.each([
    ['enable', 'enableOwn'],
    ['renew', 'renewOwn'],
  ] as const)('%s checks the code on the throttle and returns the new recovery codes', async (method, svc) => {
    const { controller, mfa, res, asRes } = setup();
    mfa[svc].mockResolvedValue(['r1', 'r2']);
    expect(await controller[method](deepa, { code: '123456' } as never, req, asRes)).toEqual({ recoveryCodes: ['r1', 'r2'] });
    expect(mfa[svc]).toHaveBeenCalledWith(deepa, '123456', '203.0.113.7');
    await controller[method](deepa, { code: '1' } as never, bare, asRes);
    expect(mfa[svc].mock.calls[1][2]).toBe('');
    mfa[svc].mockRejectedValue(new TooManyLoginAttemptsException(30));
    await expect(controller[method](deepa, { code: '1' } as never, req, asRes)).rejects.toBeInstanceOf(TooManyLoginAttemptsException);
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '30');
  });

  it('disable needs the password and a code', async () => {
    const { controller, mfa, asRes } = setup();
    await controller.disable(deepa, { password: 'pw', code: '123456' } as never, req, asRes);
    expect(mfa.disableOwn).toHaveBeenCalledWith(deepa, 'pw', '123456', '203.0.113.7');
    await controller.disable(deepa, { password: 'pw', code: '1' } as never, bare, asRes);
    expect(mfa.disableOwn.mock.calls[1][3]).toBe('');
  });
});

describe('reset', () => {
  it('refuses an Owner resetting their own factor before any check', async () => {
    const { controller, mfa, asRes } = setup();
    await expect(controller.reset(deepa, deepa.id, { code: '1' } as never, req, asRes)).rejects.toBeInstanceOf(BadRequestException);
    expect(mfa.resetAs).not.toHaveBeenCalled();
  });

  it("clears someone else's factor with the Owner's own code on the throttle", async () => {
    const { controller, mfa, res, asRes } = setup();
    await controller.reset(deepa, OTHER, { code: '654321' } as never, req, asRes);
    expect(mfa.resetAs).toHaveBeenCalledWith(deepa, OTHER, '654321', '203.0.113.7');
    await controller.reset(deepa, OTHER, {} as never, bare, asRes);
    expect(mfa.resetAs.mock.calls[1][3]).toBe('');
    mfa.resetAs.mockRejectedValue(new TooManyLoginAttemptsException(10));
    await expect(controller.reset(deepa, OTHER, { code: '1' } as never, req, asRes)).rejects.toBeInstanceOf(TooManyLoginAttemptsException);
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '10');
  });
});
