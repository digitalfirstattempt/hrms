import { ROLES } from '@fa/shared';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { LeavePolicyController } from './leave-policy.controller.js';
import type { LeavePolicyService } from './leave-policy.service.js';

const OWNER: SessionUser = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'BOSS',
  reportsToId: null,
};
const ID = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

function build() {
  const policy = {
    listTypes: vi.fn().mockResolvedValue('types'),
    createType: vi.fn().mockResolvedValue('created'),
    updateType: vi.fn().mockResolvedValue('updated'),
    changes: vi.fn().mockResolvedValue('changes'),
    listHolidays: vi.fn().mockResolvedValue('holidays'),
    createHoliday: vi.fn().mockResolvedValue('holiday'),
    deleteHoliday: vi.fn().mockResolvedValue(undefined),
    getWeeklyOffs: vi.fn().mockResolvedValue('offs'),
    setWeeklyOffs: vi.fn().mockResolvedValue('set'),
  };
  return {
    policy,
    controller: new LeavePolicyController(
      policy as unknown as LeavePolicyService,
    ),
  };
}

describe('LeavePolicyController', () => {
  it('is for the Owner only, and no route widens that', () => {
    expect(Reflect.getMetadata(ROLES_KEY, LeavePolicyController)).toEqual([
      'BOSS',
    ]);
    const routes = Object.getOwnPropertyNames(
      LeavePolicyController.prototype,
    ).filter((name) => name !== 'constructor');
    expect(routes.length).toBe(9);
    for (const name of routes) {
      const own = Reflect.getMetadata(
        ROLES_KEY,
        LeavePolicyController.prototype[
          name as keyof LeavePolicyController
        ] as object,
      ) as unknown;
      // a method's @Roles would replace the controller's list
      expect(own, name).toBeUndefined();
    }
    expect(ROLES).toContain('BOSS');
  });

  it('passes the query, the caller and the body through to the service', async () => {
    const { controller, policy } = build();
    const page = { page: 1, pageSize: 20 };
    await expect(controller.listTypes(OWNER, page)).resolves.toBe('types');
    expect(policy.listTypes).toHaveBeenCalledWith(OWNER, page);

    const body = { name: 'Casual', paid: true, carryForwardDays: 2 };
    await expect(controller.createType(OWNER, body as never)).resolves.toBe(
      'created',
    );
    expect(policy.createType).toHaveBeenCalledWith(OWNER, body);

    await expect(
      controller.updateType(OWNER, ID, { active: false }),
    ).resolves.toBe('updated');
    expect(policy.updateType).toHaveBeenCalledWith(OWNER, ID, {
      active: false,
    });
  });

  it('reads the change log with its filter', async () => {
    const { controller, policy } = build();
    const query = { page: 2, pageSize: 10, subject: 'HOLIDAY' as const };
    await expect(controller.changes(OWNER, query)).resolves.toBe('changes');
    expect(policy.changes).toHaveBeenCalledWith(OWNER, query);
  });

  it('passes holidays and weekly offs through, the caller first', async () => {
    const { controller, policy } = build();
    const query = { page: 1, pageSize: 20, year: 2026 };
    await expect(controller.listHolidays(OWNER, query)).resolves.toBe(
      'holidays',
    );
    expect(policy.listHolidays).toHaveBeenCalledWith(OWNER, query);

    const holiday = { date: '2026-12-25', name: 'Deepa day' };
    await expect(controller.createHoliday(OWNER, holiday)).resolves.toBe(
      'holiday',
    );
    expect(policy.createHoliday).toHaveBeenCalledWith(OWNER, holiday);

    await expect(controller.deleteHoliday(OWNER, ID)).resolves.toBeUndefined();
    expect(policy.deleteHoliday).toHaveBeenCalledWith(OWNER, ID);

    await expect(controller.weeklyOffs(OWNER)).resolves.toBe('offs');
    await expect(
      controller.setWeeklyOffs(OWNER, { days: [6, 0] }),
    ).resolves.toBe('set');
    expect(policy.setWeeklyOffs).toHaveBeenCalledWith(OWNER, [6, 0]);
  });
});
