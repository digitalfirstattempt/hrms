import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthService } from './auth.service.js';
import type { SessionUser } from './dto/session-user.response.js';
import { VendorPortal } from './audience.decorator.js';
import { Public } from './public.decorator.js';
import { SessionGuard } from './session.guard.js';
import type { VendorAuthService } from './vendor-auth.service.js';
import type { VendorSession } from './vendor-session.js';

const deepa: SessionUser = {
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
  code: 1,
  name: 'Deepa Staffing',
  contactName: 'Deepa',
  email: 'deepa@agency.example',
  ownerId: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
};

type FakeRequest = {
  cookies?: Record<string, unknown>;
  user?: SessionUser;
  vendor?: VendorSession;
};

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
  let userFromToken: ReturnType<typeof vi.fn>;
  let vendorFromToken: ReturnType<typeof vi.fn>;
  let guard: SessionGuard;
  const probe = Probe.prototype;

  beforeEach(() => {
    userFromToken = vi.fn();
    vendorFromToken = vi.fn();
    const auth = { userFromToken } as unknown as AuthService;
    const vendorAuth = { vendorFromToken } as unknown as VendorAuthService;
    guard = new SessionGuard(new Reflector(), auth, vendorAuth);
  });

  it('lets a @Public route through without a cookie or a lookup', async () => {
    const request: FakeRequest = {};
    await expect(
      guard.canActivate(contextFor(probe.open, Probe, request)),
    ).resolves.toBe(true);
    expect(userFromToken).not.toHaveBeenCalled();
    expect(request.user).toBeUndefined();
  });

  it('honours @Public on the controller', async () => {
    await expect(
      guard.canActivate(
        contextFor(PublicProbe.prototype.inherited, PublicProbe, {}),
      ),
    ).resolves.toBe(true);
    expect(userFromToken).not.toHaveBeenCalled();
  });

  it('loads the user from the session cookie and puts it on the request', async () => {
    userFromToken.mockResolvedValue(deepa);
    const request: FakeRequest = { cookies: { fa_session: 'token-1' } };

    await expect(
      guard.canActivate(contextFor(probe.guarded, Probe, request)),
    ).resolves.toBe(true);
    expect(userFromToken).toHaveBeenCalledWith('token-1');
    expect(request.user).toEqual(deepa);
  });

  it.each<[string, FakeRequest]>([
    ['no cookie parser output', {}],
    ['no session cookie', { cookies: { other: 'x' } }],
    ['a non-string session cookie', { cookies: { fa_session: ['a', 'b'] } }],
  ])('rejects a request with %s with 401 and no lookup', async (_, request) => {
    const run = guard.canActivate(contextFor(probe.guarded, Probe, request));
    await expect(run).rejects.toThrow(UnauthorizedException);
    await expect(run).rejects.toThrow('Please sign in.');
    expect(userFromToken).not.toHaveBeenCalled();
    expect(request.user).toBeUndefined();
  });

  it('rejects with 401 when the token names no active user', async () => {
    userFromToken.mockResolvedValue(null);
    const request: FakeRequest = { cookies: { fa_session: 'stale' } };

    await expect(
      guard.canActivate(contextFor(probe.guarded, Probe, request)),
    ).rejects.toThrow(new UnauthorizedException('Please sign in.'));
    expect(userFromToken).toHaveBeenCalledWith('stale');
    expect(request.user).toBeUndefined();
  });
  describe('vendor portal routes (T-701, D-038)', () => {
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
      expect(userFromToken).not.toHaveBeenCalled();
    });

    it('never accepts a staff session cookie on a portal route', async () => {
      userFromToken.mockResolvedValue(deepa);
      const request: FakeRequest = { cookies: { fa_session: 'staff-token' } };
      await expect(
        guard.canActivate(contextFor(portal.portal, PortalProbe, request)),
      ).rejects.toThrow(UnauthorizedException);
      expect(userFromToken).not.toHaveBeenCalled();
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
      userFromToken.mockResolvedValue(null);
      const request: FakeRequest = {
        cookies: { fa_vendor_session: 'vendor-token' },
      };
      await expect(
        guard.canActivate(contextFor(probe.guarded, Probe, request)),
      ).rejects.toThrow(UnauthorizedException);
      expect(vendorFromToken).not.toHaveBeenCalled();
      expect(userFromToken).not.toHaveBeenCalled();
      expect(request.user).toBeUndefined();
    });
  });
});
