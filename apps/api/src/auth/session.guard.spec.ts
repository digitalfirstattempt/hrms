import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { AuthService } from './auth.service.js';
import type { SessionUser } from './dto/session-user.response.js';
import { AllowOutsideShift } from './allow-outside-shift.decorator.js';
import { VendorPortal } from './audience.decorator.js';
import { Public } from './public.decorator.js';
import type { PresenceService } from '../presence/presence.service.js';
import { PassiveRequest } from './passive-request.decorator.js';
import { SessionGuard } from './session.guard.js';
import type { VendorAuthService } from './vendor-auth.service.js';
import type { VendorSession } from './vendor-session.js';

const deepa: SessionUser = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'RECRUITER',
  reportsToId: null,
};

class Probe {
  guarded() {}

  @Public()
  open() {}
}

class PassiveProbe {
  @PassiveRequest()
  poll() {}
}

class ShiftProbe {
  @AllowOutsideShift()
  checkOut() {}
}

@AllowOutsideShift()
class ShiftClassProbe {
  inherited() {}
}

@Public()
class PublicProbe {
  inherited() {}
}

@VendorPortal()
class PortalProbe {
  portal() {}

  @Public()
  login() {}
}

const acme: VendorSession = {
  id: '0c9f7c1e-2b44-4d0a-8f0a-6a1d2b3c4d5e',
  agencyId: '00000000-0000-4000-8000-000000000001',
  agencyName: 'Kumar Staffing',
  code: 1,
  name: 'Deepa Staffing',
  contactName: 'Deepa',
  email: 'deepa@agency.example',
  ownerId: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  verificationStatus: 'APPROVED',
  userId: 'login-1',
  isMain: true,
};

type FakeRequest = {
  cookies?: Record<string, unknown>;
  user?: SessionUser;
  vendor?: VendorSession;
};

/** A ConfigService stand-in with only `WEB_ORIGIN`, which names the cookies (D-065). */
function configFor(webOrigin: string): ConfigService {
  return { getOrThrow: () => webOrigin } as unknown as ConfigService;
}

function contextFor(
  handler: () => void,
  cls: object,
  request: FakeRequest,
): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => cls,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('SessionGuard', () => {
  let authenticate: ReturnType<typeof vi.fn>;
  let vendorFromToken: ReturnType<typeof vi.fn>;
  let touch: ReturnType<typeof vi.fn>;
  let presence: PresenceService;
  let guard: SessionGuard;
  const probe = Probe.prototype;

  beforeEach(() => {
    authenticate = vi.fn();
    vendorFromToken = vi.fn();
    const auth = { authenticate } as unknown as AuthService;
    const vendorAuth = { vendorFromToken } as unknown as VendorAuthService;
    touch = vi.fn();
    presence = { touch } as unknown as PresenceService;
    // A portless origin, as in production: the cookies keep their base names.
    guard = new SessionGuard(
      new Reflector(),
      auth,
      vendorAuth,
      presence,
      configFor('https://app.example.com'),
    );
  });

  it('lets a @Public route through without a cookie or a lookup', async () => {
    const request: FakeRequest = {};
    await expect(
      guard.canActivate(contextFor(probe.open, Probe, request)),
    ).resolves.toBe(true);
    expect(authenticate).not.toHaveBeenCalled();
    expect(request.user).toBeUndefined();
  });

  it('honours @Public on the controller', async () => {
    await expect(
      guard.canActivate(
        contextFor(PublicProbe.prototype.inherited, PublicProbe, {}),
      ),
    ).resolves.toBe(true);
    expect(authenticate).not.toHaveBeenCalled();
  });

  it('loads the user from the session cookie and puts it on the request', async () => {
    authenticate.mockResolvedValue({ user: deepa, sessionId: 'sid-1' });
    const request: FakeRequest = { cookies: { fa_session: 'token-1' } };

    await expect(
      guard.canActivate(contextFor(probe.guarded, Probe, request)),
    ).resolves.toBe(true);
    expect(authenticate).toHaveBeenCalledWith('token-1', {
      allowOutsideShift: false,
      passive: false,
    });
    expect(request.user).toEqual(deepa);
  });

  it('records the signed-in person as active (T-798)', async () => {
    authenticate.mockResolvedValue({ user: deepa, sessionId: 'sid-1' });
    await guard.canActivate(
      contextFor(probe.guarded, Probe, { cookies: { fa_session: 't' } }),
    );
    expect(touch).toHaveBeenCalledWith(deepa.id);
  });

  it('does not record a @PassiveRequest poll as activity, nor a rejected request', async () => {
    authenticate.mockResolvedValue({ user: deepa, sessionId: 'sid-1' });
    await guard.canActivate(
      contextFor(PassiveProbe.prototype.poll, PassiveProbe, {
        cookies: { fa_session: 't' },
      }),
    );
    expect(authenticate).toHaveBeenCalledWith('t', {
      allowOutsideShift: false,
      passive: true,
    });
    authenticate.mockResolvedValue(null);
    await expect(
      guard.canActivate(
        contextFor(probe.guarded, Probe, { cookies: { fa_session: 't' } }),
      ),
    ).rejects.toThrow(UnauthorizedException);
    expect(touch).not.toHaveBeenCalled();
  });

  it.each<[string, FakeRequest]>([
    ['no cookie parser output', {}],
    ['no session cookie', { cookies: { other: 'x' } }],
    ['a non-string session cookie', { cookies: { fa_session: ['a', 'b'] } }],
  ])('rejects a request with %s with 401 and no lookup', async (_, request) => {
    const run = guard.canActivate(contextFor(probe.guarded, Probe, request));
    await expect(run).rejects.toThrow(UnauthorizedException);
    await expect(run).rejects.toThrow('Please sign in.');
    expect(authenticate).not.toHaveBeenCalled();
    expect(request.user).toBeUndefined();
  });

  it('rejects with 401 when the token names no active user', async () => {
    authenticate.mockResolvedValue(null);
    const request: FakeRequest = { cookies: { fa_session: 'stale' } };

    await expect(
      guard.canActivate(contextFor(probe.guarded, Probe, request)),
    ).rejects.toThrow(new UnauthorizedException('Please sign in.'));
    expect(authenticate).toHaveBeenCalledWith('stale', {
      allowOutsideShift: false,
      passive: false,
    });
    expect(request.user).toBeUndefined();
  });

  describe('@AllowOutsideShift (D-028)', () => {
    it('asks the auth service to skip only the shift check on a marked route', async () => {
      authenticate.mockResolvedValue({ user: deepa, sessionId: 'sid-1' });
      const request: FakeRequest = { cookies: { fa_session: 'token-1' } };
      await expect(
        guard.canActivate(
          contextFor(ShiftProbe.prototype.checkOut, ShiftProbe, request),
        ),
      ).resolves.toBe(true);
      expect(authenticate).toHaveBeenCalledWith('token-1', {
        allowOutsideShift: true,
        passive: false,
      });
      expect(request.user).toEqual(deepa);
    });

    it('honours the mark on the controller', async () => {
      authenticate.mockResolvedValue({ user: deepa, sessionId: 'sid-1' });
      await guard.canActivate(
        contextFor(ShiftClassProbe.prototype.inherited, ShiftClassProbe, {
          cookies: { fa_session: 'token-1' },
        }),
      );
      expect(authenticate).toHaveBeenCalledWith('token-1', {
        allowOutsideShift: true,
        passive: false,
      });
    });

    it('still needs a session on a marked route', async () => {
      authenticate.mockResolvedValue(null);
      await expect(
        guard.canActivate(
          contextFor(ShiftProbe.prototype.checkOut, ShiftProbe, {
            cookies: { fa_session: 'stale' },
          }),
        ),
      ).rejects.toThrow(UnauthorizedException);
      await expect(
        guard.canActivate(
          contextFor(ShiftProbe.prototype.checkOut, ShiftProbe, {}),
        ),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('does not skip the shift check on an unmarked route', async () => {
      authenticate.mockResolvedValue({ user: deepa, sessionId: 'sid-1' });
      await guard.canActivate(
        contextFor(probe.guarded, Probe, { cookies: { fa_session: 't' } }),
      );
      expect(authenticate).toHaveBeenCalledWith('t', {
        allowOutsideShift: false,
        passive: false,
      });
    });
  });

  describe('vendor portal routes (T-701, D-040)', () => {
    const portal = PortalProbe.prototype;

    it('loads the vendor from the vendor cookie and puts it on request.vendor', async () => {
      vendorFromToken.mockResolvedValue(acme);
      const request: FakeRequest = {
        cookies: { fa_vendor_session: 'vendor-token' },
      };
      await expect(
        guard.canActivate(contextFor(portal.portal, PortalProbe, request)),
      ).resolves.toBe(true);
      expect(vendorFromToken).toHaveBeenCalledWith('vendor-token');
      expect(request.vendor).toEqual(acme);
      expect(request.user).toBeUndefined();
      expect(authenticate).not.toHaveBeenCalled();
    });

    it('never accepts a staff session cookie on a portal route', async () => {
      authenticate.mockResolvedValue({ user: deepa, sessionId: 'sid-1' });
      const request: FakeRequest = { cookies: { fa_session: 'staff-token' } };
      await expect(
        guard.canActivate(contextFor(portal.portal, PortalProbe, request)),
      ).rejects.toThrow(UnauthorizedException);
      expect(authenticate).not.toHaveBeenCalled();
      expect(vendorFromToken).not.toHaveBeenCalled();
      expect(request.vendor).toBeUndefined();
    });

    it('rejects with 401 when the token names no active vendor', async () => {
      vendorFromToken.mockResolvedValue(null);
      const request: FakeRequest = {
        cookies: { fa_vendor_session: 'stale' },
      };
      await expect(
        guard.canActivate(contextFor(portal.portal, PortalProbe, request)),
      ).rejects.toThrow(new UnauthorizedException('Please sign in.'));
    });

    it('lets a @Public route of the portal through without a lookup', async () => {
      await expect(
        guard.canActivate(contextFor(portal.login, PortalProbe, {})),
      ).resolves.toBe(true);
      expect(vendorFromToken).not.toHaveBeenCalled();
    });

    it('never accepts a vendor session cookie on a staff route', async () => {
      authenticate.mockResolvedValue(null);
      const request: FakeRequest = {
        cookies: { fa_vendor_session: 'vendor-token' },
      };
      await expect(
        guard.canActivate(contextFor(probe.guarded, Probe, request)),
      ).rejects.toThrow(UnauthorizedException);
      expect(vendorFromToken).not.toHaveBeenCalled();
      expect(authenticate).not.toHaveBeenCalled();
      expect(request.user).toBeUndefined();
    });
  });

  describe('on a local stack with a web port (T-520, D-065)', () => {
    let lane: SessionGuard;

    beforeEach(() => {
      lane = new SessionGuard(
        new Reflector(),
        { authenticate } as unknown as AuthService,
        { vendorFromToken } as unknown as VendorAuthService,
        presence,
        configFor('http://localhost:3248'),
      );
    });

    it("reads the staff cookie named for its port and ignores another stack's", async () => {
      authenticate.mockResolvedValue({ user: deepa, sessionId: 'sid-1' });
      const request: FakeRequest = {
        cookies: {
          fa_session: 'other-lane',
          fa_session_3249: 'next-lane',
          fa_session_3248: 'mine',
        },
      };
      await expect(
        lane.canActivate(contextFor(probe.guarded, Probe, request)),
      ).resolves.toBe(true);
      expect(authenticate).toHaveBeenCalledExactlyOnceWith('mine', {
        allowOutsideShift: false,
        passive: false,
      });
    });

    it('rejects a request that only has the portless staff cookie', async () => {
      const request: FakeRequest = { cookies: { fa_session: 'other-lane' } };
      await expect(
        lane.canActivate(contextFor(probe.guarded, Probe, request)),
      ).rejects.toThrow(UnauthorizedException);
      expect(authenticate).not.toHaveBeenCalled();
    });

    it('reads the vendor cookie named for its port on a portal route', async () => {
      vendorFromToken.mockResolvedValue(acme);
      const request: FakeRequest = {
        cookies: {
          fa_vendor_session: 'other-lane',
          fa_vendor_session_3248: 'mine',
        },
      };
      await expect(
        lane.canActivate(
          contextFor(PortalProbe.prototype.portal, PortalProbe, request),
        ),
      ).resolves.toBe(true);
      expect(vendorFromToken).toHaveBeenCalledExactlyOnceWith('mine');
    });
  });
});
