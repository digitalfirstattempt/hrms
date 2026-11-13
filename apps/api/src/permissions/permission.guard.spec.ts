import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '@fa/shared';
import { Public } from '../auth/public.decorator.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { PermissionGuard } from './permission.guard.js';
import type { PermissionsService } from './permissions.service.js';
import { RequirePermission } from './require-permission.decorator.js';

@Roles('ACCOUNTS')
class Probe {
  @RequirePermission('clients', 'edit')
  guarded() {}

  @RequirePermission('vendors', 'export', { module: 'vendors', action: 'view' })
  stacked() {}

  plain() {}

  @Public()
  @RequirePermission('clients', 'edit')
  publicRoute() {}
}

function contextFor(handler: () => void, role?: Role): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => Probe,
    switchToHttp: () => ({
      getRequest: () => ({ user: { id: 'u1', role: role ?? 'TL' } }),
    }),
  } as unknown as ExecutionContext;
}

describe('PermissionGuard', () => {
  const probe = Probe.prototype;
  const can = vi.fn();
  const guard = new PermissionGuard(new Reflector(), {
    can,
  } as unknown as PermissionsService);

  beforeEach(() => can.mockReset());

  it('asks the service for the route’s module and action and lets a holder through', async () => {
    can.mockResolvedValue(true);
    await expect(guard.canActivate(contextFor(probe.guarded))).resolves.toBe(
      true,
    );
    expect(can).toHaveBeenCalledWith(
      { id: 'u1', role: 'TL' },
      'clients',
      'edit',
    );
  });

  it('answers 403 when the permission does not hold', async () => {
    can.mockResolvedValue(false);
    await expect(guard.canActivate(contextFor(probe.guarded))).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('leaves a route without the decorator and a public route alone', async () => {
    await expect(guard.canActivate(contextFor(probe.plain))).resolves.toBe(
      true,
    );
    await expect(
      guard.canActivate(contextFor(probe.publicRoute)),
    ).resolves.toBe(true);
    expect(can).not.toHaveBeenCalled();
  });

  it('RolesGuard steps aside on such a route, even under a controller-level @Roles', () => {
    const roles = new RolesGuard(new Reflector());
    expect(roles.canActivate(contextFor(probe.guarded, 'TL'))).toBe(true);
    expect(() => roles.canActivate(contextFor(probe.plain, 'TL'))).toThrow(
      ForbiddenException,
    );
  });

  it('needs every stacked permission', async () => {
    can.mockImplementation((_u, _m, action: string) =>
      Promise.resolve(action === 'export'),
    );
    await expect(
      guard.canActivate(contextFor(probe.stacked)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    can.mockResolvedValue(true);
    await expect(guard.canActivate(contextFor(probe.stacked))).resolves.toBe(
      true,
    );
  });
});
