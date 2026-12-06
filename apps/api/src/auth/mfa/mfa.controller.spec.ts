import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ParseUUIDPipe,
  UnauthorizedException,
} from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants.js';
import type { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import type { AuthService } from '../auth.service.js';
import type { SessionUser } from '../dto/session-user.response.js';
import { TooManyLoginAttemptsException } from '../login-throttle.js';
import { IS_PUBLIC } from '../public.decorator.js';
import { ROLES_KEY } from '../roles.decorator.js';
import { MfaController } from './mfa.controller.js';
import type { MfaService } from './mfa.service.js';

const OWNER: SessionUser = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'BOSS',
  reportsToId: null,
  platformAdmin: false,
  recordScope: 'AGENCY',
  branch: 'Pune',
};
const OTHER_ID = '0b5e8c1a-7d44-4a39-8f6e-1c2d3e4f5a6b';
const IP = '10.0.0.1';

const env: Record<string, string> = {
  WEB_ORIGIN: 'http://localhost:3000',
  JWT_EXPIRES_IN: '3600',
};
const config = {
  getOrThrow: (key: string) => {
    if (!(key in env)) throw new Error(`Missing ${key}`);
    return env[key];
  },
} as unknown as ConfigService;

const request = (over: { ip?: string; agent?: string } = {}) =>
  ({
    ip: 'ip' in over ? over.ip : IP,
    get: (name: string) => (name === 'user-agent' ? over.agent : undefined),
  }) as unknown as Request;

describe('MfaController', () => {
  let auth: {
    verifyMfa: ReturnType<typeof vi.fn>;
    startMfaEnrolment: ReturnType<typeof vi.fn>;
    confirmMfaEnrolment: ReturnType<typeof vi.fn>;
  };
  let mfa: {
    status: ReturnType<typeof vi.fn>;
    beginEnrolment: ReturnType<typeof vi.fn>;
    enableOwn: ReturnType<typeof vi.fn>;
    renewOwn: ReturnType<typeof vi.fn>;
    disableOwn: ReturnType<typeof vi.fn>;
    resetAs: ReturnType<typeof vi.fn>;
  };
  let cookie: ReturnType<typeof vi.fn>;
  let setHeader: ReturnType<typeof vi.fn>;
  let res: Response;
  let controller: MfaController;

  const SESSION_COOKIE_OPTIONS = {
    httpOnly: true,
    sameSite: 'lax',
    secure: false,
    path: '/',
    maxAge: 3_600_000,
  };

  beforeEach(() => {
    auth = {
      verifyMfa: vi.fn(),
      startMfaEnrolment: vi.fn(),
      confirmMfaEnrolment: vi.fn(),
    };
    mfa = {
      status: vi.fn(),
      beginEnrolment: vi.fn(),
      enableOwn: vi.fn(),
      renewOwn: vi.fn(),
      disableOwn: vi.fn(),
      resetAs: vi.fn(),
    };
    cookie = vi.fn();
    setHeader = vi.fn();
    res = { cookie, setHeader } as unknown as Response;
    controller = new MfaController(
      mfa as unknown as MfaService,
      auth as unknown as AuthService,
      config,
    );
  });

  describe('verify', () => {
    it('sets the session cookie and returns the user without the data scope inputs', async () => {
      auth.verifyMfa.mockResolvedValue({ user: OWNER, token: 'T' });
      const body = await controller.verify(
        { challenge: 'C', code: '123456' },
        request({ agent: 'Test/1.0' }),
        res,
      );
      expect(auth.verifyMfa).toHaveBeenCalledWith('C', '123456', {
        ip: IP,
        userAgent: 'Test/1.0',
      });
      expect(cookie).toHaveBeenCalledWith(
        'fa_session_3000',
        'T',
        SESSION_COOKIE_OPTIONS,
      );
      expect(body).not.toHaveProperty('recordScope');
      expect(body).not.toHaveProperty('branch');
      expect(body).toEqual({
        id: OWNER.id,
        name: 'Deepa',
        email: OWNER.email,
        role: 'BOSS',
        reportsToId: null,
        agencyId: OWNER.agencyId,
        platformAdmin: false,
      });
    });

    it('passes an empty ip and user agent when the request has none', async () => {
      auth.verifyMfa.mockResolvedValue({ user: OWNER, token: 'T' });
      await controller.verify(
        { challenge: 'C', code: '123456' },
        request({ ip: undefined }),
        res,
      );
      expect(auth.verifyMfa).toHaveBeenCalledWith('C', '123456', {
        ip: '',
        userAgent: '',
      });
    });

    it('passes a wrong code (401) through with no cookie and no Retry-After', async () => {
      const wrong = new UnauthorizedException('That code is not correct.');
      auth.verifyMfa.mockRejectedValue(wrong);
      await expect(
        controller.verify({ challenge: 'C', code: '000000' }, request(), res),
      ).rejects.toBe(wrong);
      expect(cookie).not.toHaveBeenCalled();
      expect(setHeader).not.toHaveBeenCalled();
    });

    it('sets Retry-After from the error and rethrows the 429 over the throttle', async () => {
      const locked = new TooManyLoginAttemptsException(42);
      auth.verifyMfa.mockRejectedValue(locked);
      await expect(
        controller.verify({ challenge: 'C', code: '000000' }, request(), res),
      ).rejects.toBe(locked);
      expect(setHeader).toHaveBeenCalledWith('Retry-After', '42');
      expect(cookie).not.toHaveBeenCalled();
    });

    it('rethrows a non-throttle error without a Retry-After header', async () => {
      const boom = new Error('db down');
      auth.verifyMfa.mockRejectedValue(boom);
      await expect(
        controller.verify({ challenge: 'C', code: '000000' }, request(), res),
      ).rejects.toBe(boom);
      expect(setHeader).not.toHaveBeenCalled();
    });
  });

  describe('enrol during sign-in', () => {
    it('starts with the challenge and the request ip and sets no cookie', async () => {
      auth.startMfaEnrolment.mockResolvedValue({
        secret: 'S',
        otpauthUrl: 'U',
      });
      await expect(
        controller.startEnrol({ challenge: 'C' }, request(), res),
      ).resolves.toEqual({ secret: 'S', otpauthUrl: 'U' });
      expect(auth.startMfaEnrolment).toHaveBeenCalledWith('C', IP);
      expect(cookie).not.toHaveBeenCalled();
    });

    it('passes an empty ip when the request has none', async () => {
      auth.startMfaEnrolment.mockResolvedValue({
        secret: 'S',
        otpauthUrl: 'U',
      });
      await controller.startEnrol(
        { challenge: 'C' },
        request({ ip: undefined }),
        res,
      );
      expect(auth.startMfaEnrolment).toHaveBeenCalledWith('C', '');
    });

    it('lets the 409 of a recent or finished setup through, with no Retry-After', async () => {
      const conflict = new ConflictException('A setup code was just shown.');
      auth.startMfaEnrolment.mockRejectedValue(conflict);
      await expect(
        controller.startEnrol({ challenge: 'C' }, request(), res),
      ).rejects.toBe(conflict);
      expect(setHeader).not.toHaveBeenCalled();
    });

    it('sets Retry-After when the start is locked', async () => {
      auth.startMfaEnrolment.mockRejectedValue(
        new TooManyLoginAttemptsException(30),
      );
      await expect(
        controller.startEnrol({ challenge: 'C' }, request(), res),
      ).rejects.toBeInstanceOf(TooManyLoginAttemptsException);
      expect(setHeader).toHaveBeenCalledWith('Retry-After', '30');
    });

    it('confirm returns the user and the recovery codes and sets the session cookie', async () => {
      const codes = Array.from({ length: 10 }, (_, i) => `AAAAA-0000${i}`);
      auth.confirmMfaEnrolment.mockResolvedValue({
        user: OWNER,
        token: 'T',
        recoveryCodes: codes,
      });
      const body = await controller.confirmEnrol(
        { challenge: 'C', code: '123456' },
        request({ agent: 'Test/1.0' }),
        res,
      );
      expect(auth.confirmMfaEnrolment).toHaveBeenCalledWith('C', '123456', {
        ip: IP,
        userAgent: 'Test/1.0',
      });
      expect(cookie).toHaveBeenCalledWith(
        'fa_session_3000',
        'T',
        SESSION_COOKIE_OPTIONS,
      );
      expect(body.recoveryCodes).toBe(codes);
      expect(body.user).not.toHaveProperty('recordScope');
      expect(body.user).not.toHaveProperty('branch');
      expect(body.user.id).toBe(OWNER.id);
    });

    it('confirm with a wrong code writes no cookie and rethrows', async () => {
      const wrong = new UnauthorizedException('That code is not correct.');
      auth.confirmMfaEnrolment.mockRejectedValue(wrong);
      await expect(
        controller.confirmEnrol(
          { challenge: 'C', code: '000000' },
          request(),
          res,
        ),
      ).rejects.toBe(wrong);
      expect(cookie).not.toHaveBeenCalled();
    });
  });

  describe('own account', () => {
    it('status returns what the service says for the caller', async () => {
      const state = { enabled: true, required: false, recoveryCodesLeft: 4 };
      mfa.status.mockResolvedValue(state);
      await expect(controller.status(OWNER)).resolves.toBe(state);
      expect(mfa.status).toHaveBeenCalledWith(OWNER);
    });

    it('setup begins the caller own enrolment and passes the 409 through', async () => {
      mfa.beginEnrolment.mockResolvedValueOnce({
        secret: 'S',
        otpauthUrl: 'U',
      });
      await expect(controller.setup(OWNER)).resolves.toEqual({
        secret: 'S',
        otpauthUrl: 'U',
      });
      expect(mfa.beginEnrolment).toHaveBeenCalledWith(OWNER);
      const conflict = new ConflictException('Already on.');
      mfa.beginEnrolment.mockRejectedValueOnce(conflict);
      await expect(controller.setup(OWNER)).rejects.toBe(conflict);
    });

    it('enable returns only the recovery codes, passes the code and ip, and sets no cookie', async () => {
      mfa.enableOwn.mockResolvedValue(['A-B']);
      const body = await controller.enable(
        OWNER,
        { code: '123456' },
        request({ ip: '1.2.3.4' }),
        res,
      );
      expect(mfa.enableOwn).toHaveBeenCalledWith(OWNER, '123456', '1.2.3.4');
      expect(body).toEqual({ recoveryCodes: ['A-B'] });
      expect(cookie).not.toHaveBeenCalled();
    });

    it('enable sets Retry-After and rethrows the 429 over the throttle', async () => {
      mfa.enableOwn.mockRejectedValue(new TooManyLoginAttemptsException(60));
      await expect(
        controller.enable(OWNER, { code: '123456' }, request(), res),
      ).rejects.toBeInstanceOf(TooManyLoginAttemptsException);
      expect(setHeader).toHaveBeenCalledWith('Retry-After', '60');
    });

    it('enable passes a wrong code (400) through with no header', async () => {
      const wrong = new BadRequestException('That code is not correct.');
      mfa.enableOwn.mockRejectedValue(wrong);
      await expect(
        controller.enable(OWNER, { code: '000000' }, request(), res),
      ).rejects.toBe(wrong);
      expect(setHeader).not.toHaveBeenCalled();
    });

    it('enable passes an empty ip when the request has none', async () => {
      mfa.enableOwn.mockResolvedValue([]);
      await controller.enable(
        OWNER,
        { code: '123456' },
        request({ ip: undefined }),
        res,
      );
      expect(mfa.enableOwn).toHaveBeenCalledWith(OWNER, '123456', '');
    });

    it('renew returns the new recovery codes from renewOwn with the code and ip', async () => {
      mfa.renewOwn.mockResolvedValue(['X-Y']);
      await expect(
        controller.renew(OWNER, { code: '654321' }, request(), res),
      ).resolves.toEqual({ recoveryCodes: ['X-Y'] });
      expect(mfa.renewOwn).toHaveBeenCalledWith(OWNER, '654321', IP);
    });

    it('renew sets Retry-After when locked', async () => {
      mfa.renewOwn.mockRejectedValue(new TooManyLoginAttemptsException(5));
      await expect(
        controller.renew(OWNER, { code: '654321' }, request(), res),
      ).rejects.toBeInstanceOf(TooManyLoginAttemptsException);
      expect(setHeader).toHaveBeenCalledWith('Retry-After', '5');
    });

    it('disable forwards the password, code and ip and answers nothing', async () => {
      mfa.disableOwn.mockResolvedValue(undefined);
      await expect(
        controller.disable(
          OWNER,
          { password: 'p', code: '123456' },
          request(),
          res,
        ),
      ).resolves.toBeUndefined();
      expect(mfa.disableOwn).toHaveBeenCalledWith(OWNER, 'p', '123456', IP);
    });

    it('disable surfaces the 403 for a role that must keep it on', async () => {
      const refused = new ForbiddenException(
        'Your role must keep two-step verification on.',
      );
      mfa.disableOwn.mockRejectedValue(refused);
      await expect(
        controller.disable(
          OWNER,
          { password: 'p', code: '123456' },
          request(),
          res,
        ),
      ).rejects.toBe(refused);
    });

    it('disable rethrows a wrong password (400)', async () => {
      const wrong = new BadRequestException(
        'Your current password is incorrect.',
      );
      mfa.disableOwn.mockRejectedValue(wrong);
      await expect(
        controller.disable(
          OWNER,
          { password: 'bad', code: '123456' },
          request(),
          res,
        ),
      ).rejects.toBe(wrong);
      expect(setHeader).not.toHaveBeenCalled();
    });
  });

  describe('reset', () => {
    it('refuses the caller own id with 400 before any service call', async () => {
      await expect(
        controller.reset(OWNER, OWNER.id, { code: '111111' }, request(), res),
      ).rejects.toThrow(
        new BadRequestException(
          'You cannot reset your own two-step verification here.',
        ),
      );
      expect(mfa.resetAs).not.toHaveBeenCalled();
    });

    it('passes the Owner, the target id, the code and the ip to resetAs and answers nothing', async () => {
      mfa.resetAs.mockResolvedValue(undefined);
      await expect(
        controller.reset(
          OWNER,
          OTHER_ID,
          { code: '111111' },
          request({ ip: '5.5.5.5' }),
          res,
        ),
      ).resolves.toBeUndefined();
      expect(mfa.resetAs).toHaveBeenCalledWith(
        OWNER,
        OTHER_ID,
        '111111',
        '5.5.5.5',
      );
    });

    it('passes an undefined code through for an Owner with no factor', async () => {
      mfa.resetAs.mockResolvedValue(undefined);
      await controller.reset(OWNER, OTHER_ID, {}, request(), res);
      expect(mfa.resetAs).toHaveBeenCalledWith(OWNER, OTHER_ID, undefined, IP);
    });

    it('sets Retry-After and rethrows the 429 over the throttle', async () => {
      mfa.resetAs.mockRejectedValue(new TooManyLoginAttemptsException(30));
      await expect(
        controller.reset(OWNER, OTHER_ID, { code: '111111' }, request(), res),
      ).rejects.toBeInstanceOf(TooManyLoginAttemptsException);
      expect(setHeader).toHaveBeenCalledWith('Retry-After', '30');
    });

    it('validates :userId as a UUID', () => {
      const args = Reflect.getMetadata(
        ROUTE_ARGS_METADATA,
        MfaController,
        'reset',
      ) as Record<string, { data?: string; pipes: unknown[] }>;
      const userId = Object.values(args).find((arg) => arg.data === 'userId');
      expect(userId?.pipes).toContain(ParseUUIDPipe);
    });
  });

  describe('r2-13 gaps', () => {
    it('confirm enrolment sets Retry-After, sets no cookie and rethrows the 429', async () => {
      const locked = new TooManyLoginAttemptsException(42);
      auth.confirmMfaEnrolment.mockRejectedValue(locked);
      await expect(
        controller.confirmEnrol(
          { challenge: 'C', code: '000000' },
          request(),
          res,
        ),
      ).rejects.toBe(locked);
      expect(setHeader).toHaveBeenCalledWith('Retry-After', '42');
      expect(cookie).not.toHaveBeenCalled();
    });

    it('confirm enrolment passes an empty user agent when the request has none', async () => {
      auth.confirmMfaEnrolment.mockResolvedValue({
        user: OWNER,
        token: 'T',
        recoveryCodes: [],
      });
      await controller.confirmEnrol(
        { challenge: 'C', code: '123456' },
        request(),
        res,
      );
      expect(auth.confirmMfaEnrolment).toHaveBeenCalledWith('C', '123456', {
        ip: IP,
        userAgent: '',
      });
      expect(cookie).toHaveBeenCalledTimes(1);
    });

    it('verify passes an empty user agent when the request has no User-Agent header and still sets the cookie', async () => {
      auth.verifyMfa.mockResolvedValue({ user: OWNER, token: 'T' });
      await controller.verify(
        { challenge: 'C', code: '123456' },
        request(),
        res,
      );
      expect(auth.verifyMfa).toHaveBeenCalledWith('C', '123456', {
        ip: IP,
        userAgent: '',
      });
      expect(cookie).toHaveBeenCalledTimes(1);
    });

    it('renew passes an empty ip when the request has none', async () => {
      mfa.renewOwn.mockResolvedValue(['X-Y']);
      await expect(
        controller.renew(
          OWNER,
          { code: '654321' },
          request({ ip: undefined }),
          res,
        ),
      ).resolves.toEqual({ recoveryCodes: ['X-Y'] });
      expect(mfa.renewOwn).toHaveBeenCalledWith(OWNER, '654321', '');
    });

    it('renew passes a wrong code (400) through with no header', async () => {
      const wrong = new BadRequestException('That code is not correct.');
      mfa.renewOwn.mockRejectedValue(wrong);
      await expect(
        controller.renew(OWNER, { code: '000000' }, request(), res),
      ).rejects.toBe(wrong);
      expect(setHeader).not.toHaveBeenCalled();
    });

    it('disable passes an empty ip when the request has none and answers nothing', async () => {
      mfa.disableOwn.mockResolvedValue(undefined);
      await expect(
        controller.disable(
          OWNER,
          { password: 'p', code: '123456' },
          request({ ip: undefined }),
          res,
        ),
      ).resolves.toBeUndefined();
      expect(mfa.disableOwn).toHaveBeenCalledWith(OWNER, 'p', '123456', '');
    });

    it('disable sets Retry-After and rethrows the 429 on a locked attempt', async () => {
      const locked = new TooManyLoginAttemptsException(30);
      mfa.disableOwn.mockRejectedValue(locked);
      await expect(
        controller.disable(
          OWNER,
          { password: 'p', code: '123456' },
          request(),
          res,
        ),
      ).rejects.toBe(locked);
      expect(setHeader).toHaveBeenCalledWith('Retry-After', '30');
    });

    it('reset passes an empty ip when the request has none and touches no cookie', async () => {
      mfa.resetAs.mockResolvedValue(undefined);
      await controller.reset(
        OWNER,
        OTHER_ID,
        { code: '111111' },
        request({ ip: undefined }),
        res,
      );
      expect(mfa.resetAs).toHaveBeenCalledWith(OWNER, OTHER_ID, '111111', '');
      expect(cookie).not.toHaveBeenCalled();
    });

    it('reset passes a missing-code 400 through with no Retry-After', async () => {
      const missing = new BadRequestException(
        'Enter your current two-step verification code.',
      );
      mfa.resetAs.mockRejectedValue(missing);
      await expect(
        controller.reset(OWNER, OTHER_ID, {}, request(), res),
      ).rejects.toBe(missing);
      expect(setHeader).not.toHaveBeenCalled();
    });

    it('reset passes the 404 of a person outside the Owner agency through, with the Owner as caller', async () => {
      const notFound = new NotFoundException('Person not found.');
      mfa.resetAs.mockRejectedValue(notFound);
      await expect(
        controller.reset(OWNER, OTHER_ID, { code: '111111' }, request(), res),
      ).rejects.toBe(notFound);
      expect(mfa.resetAs.mock.calls[0][0]).toBe(OWNER);
      expect(mfa.resetAs.mock.calls[0][0].agencyId).toBe(OWNER.agencyId);
    });
  });

  describe('route metadata', () => {
    const proto = MfaController.prototype;
    const roles = (handler: object) =>
      Reflect.getMetadata(ROLES_KEY, handler) as unknown;
    const isPublic = (handler: object) =>
      Reflect.getMetadata(IS_PUBLIC, handler) as unknown;

    it('limits only the reset to the Owner', () => {
      expect(roles(proto.reset)).toEqual(['BOSS']);
      for (const handler of [
        proto.status,
        proto.setup,
        proto.enable,
        proto.renew,
        proto.disable,
      ]) {
        expect(roles(handler)).toBeUndefined();
      }
    });

    it('is public only for the three sign-in steps', () => {
      for (const handler of [
        proto.verify,
        proto.startEnrol,
        proto.confirmEnrol,
      ]) {
        expect(isPublic(handler)).toBe(true);
      }
      for (const handler of [
        proto.status,
        proto.setup,
        proto.enable,
        proto.renew,
        proto.disable,
        proto.reset,
      ]) {
        expect(isPublic(handler)).toBeUndefined();
      }
    });
  });
});
