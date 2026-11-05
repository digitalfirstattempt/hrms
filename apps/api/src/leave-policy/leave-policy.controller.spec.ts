import { Reflector } from '@nestjs/core';
import type { Role } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import { LeavePolicyController } from './leave-policy.controller.js';
import type { LeavePolicyService } from './leave-policy.service.js';
import type { CreateHolidayDto, ListHolidaysQuery } from './dto/holiday.dto.js';
import type {
  CreateLeaveTypeDto,
  ListLeaveTypesQuery,
  UpdateLeaveTypeDto,
} from './dto/leave-type.dto.js';

const owner: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'BOSS',
  reportsToId: null,
};

const TYPE_ID = '7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d';
const HOLIDAY_ID = '1f2e3d4c-5b6a-4978-8a9b-0c1d2e3f4a5b';

const reflector = new Reflector();

/** The roles a route answers to: its own `@Roles`, else the controller's. */
function rolesFor(route: keyof LeavePolicyController): Role[] | undefined {
  return reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
    LeavePolicyController.prototype[route],
    LeavePolicyController,
  ]);
}

function makeService() {
  return {
    listTypes: vi.fn(),
    createType: vi.fn(),
    updateType: vi.fn(),
    listHolidays: vi.fn(),
    createHoliday: vi.fn(),
    deleteHoliday: vi.fn(),
    getWeeklyOffs: vi.fn(),
    setWeeklyOffs: vi.fn(),
  };
}

describe('LeavePolicyController', () => {
  let service: ReturnType<typeof makeService>;

  function controller() {
    return new LeavePolicyController(service as unknown as LeavePolicyService);
  }

  beforeEach(() => {
    service = makeService();
  });

  it('limits every route to the Owner (LEAVE_POLICY_ROLES)', () => {
    for (const route of [
      'listTypes',
      'createType',
      'updateType',
      'listHolidays',
      'createHoliday',
      'deleteHoliday',
      'weeklyOffs',
      'setWeeklyOffs',
    ] as const) {
      expect(rolesFor(route)).toEqual(['BOSS']);
    }
  });

  it('listTypes passes the query through and returns the page', async () => {
    const page = { items: [], total: 0, page: 1, pageSize: 20 };
    const query = { page: 1 } as ListLeaveTypesQuery;
    service.listTypes.mockResolvedValue(page);

    await expect(controller().listTypes(query)).resolves.toBe(page);
    expect(service.listTypes).toHaveBeenCalledWith(query);
  });

  it('createType passes the caller and the body, and returns the new type', async () => {
    const body = {
      name: 'Casual leave',
      paid: true,
    } as unknown as CreateLeaveTypeDto;
    const created = { id: TYPE_ID, name: 'Casual leave' };
    service.createType.mockResolvedValue(created);

    await expect(controller().createType(owner, body)).resolves.toBe(created);
    expect(service.createType).toHaveBeenCalledWith(owner, body);
  });

  it('updateType passes the caller, the id and the body', async () => {
    const body = { active: false } as unknown as UpdateLeaveTypeDto;
    const updated = { id: TYPE_ID, active: false };
    service.updateType.mockResolvedValue(updated);

    await expect(controller().updateType(owner, TYPE_ID, body)).resolves.toBe(
      updated,
    );
    expect(service.updateType).toHaveBeenCalledWith(owner, TYPE_ID, body);
  });

  it('listHolidays passes the query through and returns the page', async () => {
    const page = { items: [], total: 0, page: 1, pageSize: 20 };
    const query = { year: 2026 } as ListHolidaysQuery;
    service.listHolidays.mockResolvedValue(page);

    await expect(controller().listHolidays(query)).resolves.toBe(page);
    expect(service.listHolidays).toHaveBeenCalledWith(query);
  });

  it('createHoliday passes the caller and the body, and returns the holiday', async () => {
    const body = {
      date: '2026-08-15',
      name: 'Independence Day',
    } as unknown as CreateHolidayDto;
    const created = { id: HOLIDAY_ID, date: '2026-08-15' };
    service.createHoliday.mockResolvedValue(created);

    await expect(controller().createHoliday(owner, body)).resolves.toBe(
      created,
    );
    expect(service.createHoliday).toHaveBeenCalledWith(owner, body);
  });

  it('deleteHoliday passes the caller and the id and resolves with no body', async () => {
    service.deleteHoliday.mockResolvedValue(undefined);

    await expect(
      controller().deleteHoliday(owner, HOLIDAY_ID),
    ).resolves.toBeUndefined();
    expect(service.deleteHoliday).toHaveBeenCalledWith(owner, HOLIDAY_ID);
  });

  it('weeklyOffs returns the service result and takes no caller', async () => {
    const offs = { days: [0] };
    service.getWeeklyOffs.mockResolvedValue(offs);

    await expect(controller().weeklyOffs()).resolves.toBe(offs);
    expect(service.getWeeklyOffs).toHaveBeenCalledWith();
  });

  it('setWeeklyOffs passes the caller and only the days from the body', async () => {
    const saved = { days: [0, 6] };
    service.setWeeklyOffs.mockResolvedValue(saved);

    await expect(
      controller().setWeeklyOffs(owner, { days: [6, 0] }),
    ).resolves.toBe(saved);
    expect(service.setWeeklyOffs).toHaveBeenCalledWith(owner, [6, 0]);
  });
});
