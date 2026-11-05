import { Reflector } from '@nestjs/core';
import type { Role } from '@fa/shared';
import { ALLOW_OUTSIDE_SHIFT } from '../auth/allow-outside-shift.decorator.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { ROLES_KEY } from '../auth/roles.decorator.js';
import { AttendanceController } from './attendance.controller.js';
import type { AttendanceService } from './attendance.service.js';
import type { MonthAttendanceQuery } from './dto/month-attendance.query.js';
import type {
  ListAttendanceQuery,
  TeamAttendanceQuery,
} from './dto/list-attendance.query.js';

const recruiter: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'RECRUITER',
  reportsToId: null,
};

const reflector = new Reflector();

/** The roles a route answers to: its own `@Roles`, else the controller's (none = any role). */
function rolesFor(route: keyof AttendanceController): Role[] | undefined {
  return reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
    AttendanceController.prototype[route],
    AttendanceController,
  ]);
}

/** True when the route is marked `@AllowOutsideShift()` (D-028). */
function allowsOutsideShift(route: keyof AttendanceController): boolean {
  return (
    reflector.getAllAndOverride<boolean | undefined>(ALLOW_OUTSIDE_SHIFT, [
      AttendanceController.prototype[route],
      AttendanceController,
    ]) === true
  );
}

function makeService() {
  return {
    today: vi.fn(),
    checkIn: vi.fn(),
    checkOut: vi.fn(),
    list: vi.fn(),
    month: vi.fn(),
    team: vi.fn(),
  };
}

describe('AttendanceController', () => {
  let service: ReturnType<typeof makeService>;

  function controller() {
    return new AttendanceController(service as unknown as AttendanceService);
  }

  beforeEach(() => {
    service = makeService();
  });

  it('lets today and check-out run after the shift ends, but not check-in', () => {
    expect(allowsOutsideShift('today')).toBe(true);
    expect(allowsOutsideShift('checkOut')).toBe(true);
    expect(allowsOutsideShift('checkIn')).toBe(false);
  });

  it('restricts the team board to the leads (ATTENDANCE_LEAD_ROLES)', () => {
    expect(rolesFor('team')).toEqual(['BOSS', 'MANAGER', 'TL']);
  });

  it('leaves the self-service routes open to every role', () => {
    expect(rolesFor('today')).toBeUndefined();
    expect(rolesFor('checkIn')).toBeUndefined();
    expect(rolesFor('checkOut')).toBeUndefined();
    expect(rolesFor('list')).toBeUndefined();
    expect(rolesFor('month')).toBeUndefined();
  });

  it('today passes the caller and returns the day', async () => {
    const day = { status: 'NOT_CHECKED_IN' };
    service.today.mockResolvedValue(day);

    await expect(controller().today(recruiter)).resolves.toBe(day);
    expect(service.today).toHaveBeenCalledWith(recruiter);
  });

  it('checkIn passes only the caller, so the user cannot check in for someone else', async () => {
    const day = { status: 'CHECKED_IN' };
    service.checkIn.mockResolvedValue(day);

    await expect(controller().checkIn(recruiter)).resolves.toBe(day);
    expect(service.checkIn).toHaveBeenCalledWith(recruiter);
  });

  it('checkIn propagates a 409 when already checked in', async () => {
    const conflict = new Error('Already checked in today.');
    service.checkIn.mockRejectedValue(conflict);

    await expect(controller().checkIn(recruiter)).rejects.toBe(conflict);
  });

  it('checkOut passes only the caller and returns the closed day', async () => {
    const day = { status: 'CHECKED_OUT' };
    service.checkOut.mockResolvedValue(day);

    await expect(controller().checkOut(recruiter)).resolves.toBe(day);
    expect(service.checkOut).toHaveBeenCalledWith(recruiter);
  });

  it('checkOut propagates a 409 when not checked in', async () => {
    const conflict = new Error('Not checked in.');
    service.checkOut.mockRejectedValue(conflict);

    await expect(controller().checkOut(recruiter)).rejects.toBe(conflict);
  });

  it('list passes the caller and the query and returns the page', async () => {
    const page = { items: [], total: 0, page: 1, pageSize: 20 };
    const query = {
      from: '2026-11-01',
      to: '2026-11-03',
    } as ListAttendanceQuery;
    service.list.mockResolvedValue(page);

    await expect(controller().list(recruiter, query)).resolves.toBe(page);
    expect(service.list).toHaveBeenCalledWith(recruiter, query);
  });

  it('month passes the caller and the query and returns the calendar', async () => {
    const calendar = { month: '2026-11', days: [] };
    const query = {
      month: '2026-11',
      userId: recruiter.id,
    } as MonthAttendanceQuery;
    service.month.mockResolvedValue(calendar);

    await expect(controller().month(recruiter, query)).resolves.toBe(calendar);
    expect(service.month).toHaveBeenCalledWith(recruiter, query);
  });

  it('month propagates a 404 for a person outside the caller scope', async () => {
    const outside = new Error('Not found.');
    service.month.mockRejectedValue(outside);

    await expect(
      controller().month(recruiter, {
        month: '2026-11',
      } as MonthAttendanceQuery),
    ).rejects.toBe(outside);
  });

  it('team passes the caller and the date query and returns the board', async () => {
    const board = { date: '2026-11-03', items: [] };
    const query = { date: '2026-11-03' } as TeamAttendanceQuery;
    service.team.mockResolvedValue(board);

    await expect(controller().team(recruiter, query)).resolves.toBe(board);
    expect(service.team).toHaveBeenCalledWith(recruiter, query);
  });
});
