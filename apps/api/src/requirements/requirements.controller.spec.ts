import { resolvePermission, type Role } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import type { PermissionsService } from '../permissions/permissions.service.js';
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
