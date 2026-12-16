import { ForbiddenException, RequestMethod } from '@nestjs/common';
import { resolvePermission, type Role } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { PermissionsService } from '../permissions/permissions.service.js';
import { PERMISSION_KEY } from '../permissions/require-permission.decorator.js';
import type { RequirementClientOptionsService } from './requirement-client-options.service.js';
import { RequirementsController } from './requirements.controller.js';
import type { RequirementsService } from './requirements.service.js';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const user = { id: id(1), role: 'TL', agencyId: id(99) } as SessionUser;

/** `POST /requirements/:id/assignments/bulk` (T-2445): the controller only reads the vendors permission. */
describe('RequirementsController.assignMany', () => {
  const assignMany = vi.fn().mockResolvedValue({ ok: true });
  const can = vi.fn();
  // The other services are not used by this route.
  const unused = undefined as never;
  const controller = new RequirementsController(
    { assignMany } as unknown as RequirementsService,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    { can } as unknown as PermissionsService,
    unused,
  );

  beforeEach(() => {
    assignMany.mockClear();
    can.mockReset();
  });

  it.each([true, false])(
    'passes the vendors assign permission (%s) when vendors are named',
    async (allowed) => {
      can.mockResolvedValueOnce(allowed);
      const body = { userIds: [id(5)], vendorIds: [id(40)] };
      await controller.assignMany(user, id(20), body);
      expect(can).toHaveBeenCalledWith(user, 'vendors', 'assign');
      expect(assignMany).toHaveBeenCalledWith(user, id(20), body, allowed);
    },
  );

  it.each([{ userIds: [id(5)] }, { userIds: [id(5)], vendorIds: [] }])(
    'does not read the permission when no vendor is named: %o',
    async (body) => {
      await controller.assignMany(user, id(20), body);
      expect(can).not.toHaveBeenCalled();
      expect(assignMany).toHaveBeenCalledWith(user, id(20), body, false);
    },
  );
});

/** `POST /requirements/:id/assignments/bulk-remove` (T-2454): the same vendors permission as the bulk send. */
describe('RequirementsController.unassignMany', () => {
  const unassignMany = vi.fn().mockResolvedValue({ ok: true });
  const can = vi.fn();
  const unused = undefined as never;
  const controller = new RequirementsController(
    { unassignMany } as unknown as RequirementsService,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    { can } as unknown as PermissionsService,
    unused,
  );

  beforeEach(() => {
    unassignMany.mockClear();
    can.mockReset();
  });

  it.each([true, false])(
    'passes the vendors assign permission (%s) when vendors are named',
    async (allowed) => {
      can.mockResolvedValueOnce(allowed);
      const body = { userIds: [id(5)], vendorIds: [id(40)] };
      await controller.unassignMany(user, id(20), body);
      expect(can).toHaveBeenCalledWith(user, 'vendors', 'assign');
      expect(unassignMany).toHaveBeenCalledWith(user, id(20), body, allowed);
    },
  );

  it('does not read the permission when only people are named', async () => {
    const body = { userIds: [id(5)] };
    await controller.unassignMany(user, id(20), body);
    expect(can).not.toHaveBeenCalled();
    expect(unassignMany).toHaveBeenCalledWith(user, id(20), body, false);
  });
});

/** `POST /requirements` with people and vendors to send it to (T-2454): each part needs its own assign permission. */
describe('RequirementsController.create with targets', () => {
  const create = vi.fn().mockResolvedValue({ id: id(20) });
  const can = vi.fn();
  const unused = undefined as never;
  const controller = new RequirementsController(
    { create } as unknown as RequirementsService,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    { can } as unknown as PermissionsService,
    unused,
  );
  const base = { clientId: id(30), title: 'Deepa', openings: 1 };

  beforeEach(() => {
    create.mockClear();
    can.mockReset();
  });

  it('reads no permission and shares with nobody when none are named', async () => {
    await controller.create(user, base);
    expect(can).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledWith(user, base, undefined, false);
  });

  it('refuses people without the requirements assign permission (403), and adds nothing', async () => {
    can.mockResolvedValueOnce(false);
    await expect(
      controller.create(user, { ...base, userIds: [id(5)] }),
    ).rejects.toThrow(ForbiddenException);
    expect(can).toHaveBeenCalledWith(user, 'requirements', 'assign');
    expect(create).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'passes the vendors assign permission (%s) when vendors are named',
    async (allowed) => {
      can.mockResolvedValueOnce(allowed);
      const body = { ...base, vendorIds: [id(40)] };
      await controller.create(user, body);
      expect(can).toHaveBeenCalledWith(user, 'vendors', 'assign');
      expect(create).toHaveBeenCalledWith(user, body, undefined, allowed);
    },
  );

  it('people and vendors: both permissions are read, in that order', async () => {
    can.mockResolvedValueOnce(true).mockResolvedValueOnce(true);
    const body = { ...base, userIds: [id(5)], vendorIds: [id(40)] };
    await controller.create(user, body);
    expect(can).toHaveBeenNthCalledWith(1, user, 'requirements', 'assign');
    expect(can).toHaveBeenNthCalledWith(2, user, 'vendors', 'assign');
    expect(create).toHaveBeenCalledWith(user, body, undefined, true);
  });
});

/** The default role matrix the bulk route stands on (D-22445): the route is requirements assign, vendors need vendors assign. */
describe('bulk send role defaults', () => {
  it.each<[Role, boolean, boolean]>([
    ['BOSS', true, true],
    ['MANAGER', true, true],
    ['TL', true, false],
    ['RECRUITER', false, false],
    ['ACCOUNTS', false, false],
  ])(
    '%s: requirements assign %s, vendors assign %s',
    (role, people, vendors) => {
      expect(
        resolvePermission({ role, module: 'requirements', action: 'assign' }),
      ).toBe(people);
      expect(
        resolvePermission({ role, module: 'vendors', action: 'assign' }),
      ).toBe(vendors);
    },
  );
});

/** `GET /requirements/client-options` (T-2459, D-22459): the client step of Add to pipeline for every role that reads requirements. */
describe('RequirementsController.clientOptionsOf', () => {
  const options = vi.fn().mockResolvedValue({ items: [], total: 0 });
  const unused = undefined as never;
  const controller = new RequirementsController(
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    { options } as unknown as RequirementClientOptionsService,
  );
  const method = RequirementsController.prototype.clientOptionsOf;

  it('passes the session user and the query to the service', async () => {
    const query = { page: 2, pageSize: 10, q: 'deepa' };
    await controller.clientOptionsOf(user, query);
    expect(options).toHaveBeenCalledExactlyOnceWith(user, query);
  });

  it('is a GET of client-options guarded by requirements view', () => {
    expect(Reflect.getMetadata('path', method)).toBe('client-options');
    expect(Reflect.getMetadata('method', method)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PERMISSION_KEY, method)).toEqual({
      module: 'requirements',
      action: 'view',
      also: [],
    });
  });

  it('is declared before `:id`, so client-options is not read as an id', () => {
    const names = Object.getOwnPropertyNames(RequirementsController.prototype);
    expect(names.indexOf('clientOptionsOf')).toBeGreaterThan(-1);
    expect(names.indexOf('clientOptionsOf')).toBeLessThan(
      names.indexOf('findOne'),
    );
  });

  it.each<[Role, boolean]>([
    ['BOSS', true],
    ['MANAGER', true],
    ['TL', true],
    ['RECRUITER', true],
    ['ACCOUNTS', false],
  ])(
    '%s may call it by default: %s (others get 403 from the permission guard)',
    (role, allowed) => {
      expect(
        resolvePermission({ role, module: 'requirements', action: 'view' }),
      ).toBe(allowed);
    },
  );
});

/** `GET /requirements/:id/payout-term-changes`: the payout term history, scoped in the service. */
describe('RequirementsController.payoutTermChanges', () => {
  const changes = vi.fn().mockResolvedValue({ items: [] });
  const unused = undefined as never;
  const controller = new RequirementsController(
    unused,
    unused,
    unused,
    { changes } as never,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
  );
  const method = Object.getOwnPropertyDescriptor(
    RequirementsController.prototype,
    'payoutTermChanges',
  )?.value as object;

  it('passes the session user, the id and the page to the service', async () => {
    const query = { page: 2, pageSize: 10 };
    await controller.payoutTermChanges(user, id(20), query as never);
    expect(changes).toHaveBeenCalledExactlyOnceWith(user, id(20), query);
  });

  it('is a GET of :id/payout-term-changes guarded by requirements view', () => {
    expect(Reflect.getMetadata('path', method)).toBe(':id/payout-term-changes');
    expect(Reflect.getMetadata('method', method)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PERMISSION_KEY, method)).toEqual({
      module: 'requirements',
      action: 'view',
      also: [],
    });
  });
});
