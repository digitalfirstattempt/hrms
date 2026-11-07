import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '@fa/shared';
import { VendorPortal } from './audience.decorator.js';
import { Public } from './public.decorator.js';
import { Roles } from './roles.decorator.js';
import { RolesGuard } from './roles.guard.js';

class Probe {
  @Roles('BOSS', 'MANAGER')
  managersOnly() {}

  open() {}

  @Public()
  @Roles('BOSS')
  publicRoute() {}
}

@Roles('ACCOUNTS')
class AccountsProbe {
  inherited() {}

  @Roles('BOSS')
  overridden() {}
}

@VendorPortal()
class PortalProbe {
  open() {}

  @Roles('BOSS')
  mistaken() {}
}

function contextFor(
  handler: () => void,
  cls: object,
  role?: Role,
): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => cls,
    switchToHttp: () => ({
      getRequest: () =>
        role
          ? {
              user: {
                agencyId: '00000000-0000-4000-8000-000000000001',
                id: 'u1',
                role,
              },
            }
          : {},
    }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard', () => {
  const guard = new RolesGuard(new Reflector());
  const probe = Probe.prototype;
  const accounts = AccountsProbe.prototype;

  it('lets a listed role through', () => {
    expect(
      guard.canActivate(contextFor(probe.managersOnly, Probe, 'MANAGER')),
    ).toBe(true);
    expect(
      guard.canActivate(contextFor(probe.managersOnly, Probe, 'BOSS')),
    ).toBe(true);
  });

  it.each<Role>(['RECRUITER', 'TL', 'ACCOUNTS'])(
    'rejects %s with 403 on a BOSS/MANAGER route',
    (role) => {
      const run = () =>
        guard.canActivate(contextFor(probe.managersOnly, Probe, role));
      expect(run).toThrow(ForbiddenException);
      expect(run).toThrow('You do not have permission to do this.');
    },
  );

  it('does not let BOSS through unless it is listed', () => {
    expect(() =>
      guard.canActivate(contextFor(accounts.inherited, AccountsProbe, 'BOSS')),
    ).toThrow(ForbiddenException);
  });

  it('allows any signed-in role on a route without @Roles', () => {
    expect(guard.canActivate(contextFor(probe.open, Probe, 'RECRUITER'))).toBe(
      true,
    );
  });

  it('skips @Public routes, which have no user', () => {
    expect(guard.canActivate(contextFor(probe.publicRoute, Probe))).toBe(true);
  });

  it('uses the controller list, and a method list replaces it', () => {
    expect(
      guard.canActivate(
        contextFor(accounts.inherited, AccountsProbe, 'ACCOUNTS'),
      ),
    ).toBe(true);
    expect(
      guard.canActivate(contextFor(accounts.overridden, AccountsProbe, 'BOSS')),
    ).toBe(true);
    expect(() =>
      guard.canActivate(
        contextFor(accounts.overridden, AccountsProbe, 'ACCOUNTS'),
      ),
    ).toThrow(ForbiddenException);
  });

  it('skips a vendor-portal route: it has no staff user, so no role applies (T-701)', () => {
    const portal = PortalProbe.prototype;
    expect(guard.canActivate(contextFor(portal.open, PortalProbe))).toBe(true);
    // Even a @Roles mistake on a portal route cannot make it read a missing user.
    expect(guard.canActivate(contextFor(portal.mistaken, PortalProbe))).toBe(
      true,
    );
  });
});
