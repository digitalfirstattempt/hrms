import { ConflictException, Logger, NotFoundException } from '@nestjs/common';
import type { Role } from '@fa/shared';
import {
  attendancePeopleScope,
  attendanceScope,
} from '../common/data-scope.js';
import { Prisma } from '../generated/prisma/client.js';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type {
  AttendanceRules,
  AttendanceRulesService,
} from '../attendance-rules/attendance-rules.service.js';
import type { LeavePolicyService } from '../leave-policy/leave-policy.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  AttendanceService,
  shortfallRaisedMessage,
} from './attendance.service.js';
import type {
  ListAttendanceQuery,
  TeamAttendanceQuery,
} from './dto/list-attendance.query.js';
import type { MonthAttendanceQuery } from './dto/month-attendance.query.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const OTHER = '0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d';
const caller = (role: Role = 'RECRUITER') => ({
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role,
});

/** India is UTC+05:30, so 04:15 UTC is 09:45 in India. */
const NOW = new Date('2026-10-13T04:15:00Z');
const DAY_SHIFT = {
  shiftStartMinute: 9 * 60 + 30,
  shiftEndMinute: 18 * 60 + 30,
};
const NIGHT_SHIFT = { shiftStartMinute: 22 * 60, shiftEndMinute: 6 * 60 };
const NO_SHIFT = { shiftStartMinute: null, shiftEndMinute: null };

type Shift = {
  shiftStartMinute: number | null;
  shiftEndMinute: number | null;
};

const row = (
  over: Partial<{
    checkOutAt: Date | null;
    day: Date;
    checkInAt: Date;
  }> = {},
) => ({
  id: 'a1',
  day: over.day ?? new Date('2026-10-13T00:00:00.000Z'),
  checkInAt: over.checkInAt ?? NOW,
  checkOutAt: over.checkOutAt ?? null,
  lateMinutes: 15,
  breaks: [] as { startedAt: Date; endedAt: Date | null }[],
});

const prismaError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('Database refused', {
    code,
    clientVersion: '7.10.0',
  });

/** A Prisma mock for the attendance service; `over` swaps any call. */
function mock(
  over: {
    shift?: Shift | null;
    existing?: { id: string; checkOutAt?: Date | null } | null;
    todayRecord?: ReturnType<typeof row> | null;
    onLeave?: boolean;
    create?: ReturnType<typeof vi.fn>;
    updated?: number;
    openBreak?: { startedAt: Date } | null;
    createBreak?: ReturnType<typeof vi.fn>;
    breakEnded?: number;
  } = {},
) {
  const userFindFirst = vi
    .fn()
    .mockResolvedValue(over.shift === undefined ? DAY_SHIFT : over.shift);
  const attendanceFindFirst = vi
    .fn()
    // The first read of a check-in / check-out is the existing-row check; `today()` reads after.
    .mockResolvedValueOnce(over.existing === undefined ? null : over.existing)
    .mockResolvedValue(over.todayRecord ?? null);
  const prisma = {
    user: {
      findFirst: userFindFirst,
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    attendanceDay: {
      findFirst: attendanceFindFirst,
      create: over.create ?? vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: over.updated ?? 1 }),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    },
    leaveRequest: {
      findFirst: vi
        .fn()
        .mockResolvedValue(over.onLeave ? { id: 'leave-1' } : null),
      findMany: vi.fn().mockResolvedValue([]),
    },
    attendanceBreak: {
      findFirst: vi.fn().mockResolvedValue(over.openBreak ?? null),
      create: over.createBreak ?? vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: over.breakEnded ?? 1 }),
    },
    $transaction: vi.fn(
      (arg: Promise<unknown>[] | ((tx: object) => unknown)) =>
        Array.isArray(arg) ? Promise.all(arg) : arg(prisma),
    ),
  };
  return prisma;
}

/** Scoped attendance rules (T-2149) as the agency values: every value `value`, the late grace `grace`. */
const rulesOf = (
  value: number,
  grace = 0,
  idle = value,
): AttendanceRulesService => {
  const rules: AttendanceRules = {
    activeHoursTargetMinutes: { value, scopeKind: 'AGENCY' },
    lunchAllowanceMinutes: { value, scopeKind: 'AGENCY' },
    teaAllowanceMinutes: { value, scopeKind: 'AGENCY' },
    lateGraceMinutes: { value: grace, scopeKind: 'AGENCY' },
    halfDayThresholdMinutes: { value: 0, scopeKind: 'AGENCY' },
    idleMinutes: { value: idle, scopeKind: 'DEPARTMENT' },
  };
  return {
    rulesOf: vi.fn().mockResolvedValue(rules),
    rulesFor: vi.fn((_agency: string, people: { id: string }[]) =>
      Promise.resolve(new Map(people.map((p) => [p.id, rules]))),
    ),
  } as unknown as AttendanceRulesService;
};

const service = (prisma: object, grace = 0, idle = 10) =>
  new AttendanceService(
    prisma as unknown as PrismaService,
    {
      rules: vi.fn().mockResolvedValue({
        weeklyOffs: [],
        weeklyOffScopes: [],
        holidays: new Map(),
      }),
    } as unknown as LeavePolicyService,
    { get: vi.fn().mockResolvedValue(10) } as unknown as AppSettingsService,
    rulesOf(10, grace, idle),
  );

describe('AttendanceService.checkIn (D-033)', () => {
  it("writes the caller's row for today with the check-in time and the minutes late", async () => {
    const prisma = mock();
    await service(prisma).checkIn(caller(), NOW);
    // 09:45 against a 09:30 start is 15 minutes late.
    expect(prisma.attendanceDay.create).toHaveBeenCalledWith({
      data: {
        userId: ME,
        day: new Date('2026-10-13T00:00:00.000Z'),
        checkInAt: NOW,
        lateMinutes: 15,
      },
    });
  });

  it('is on time (0 minutes) exactly at the shift start, with no grace', async () => {
    const prisma = mock();
    await service(prisma).checkIn(caller(), new Date('2026-10-13T04:00:00Z'));
    expect(
      prisma.attendanceDay.create.mock.calls[0]?.[0].data.lateMinutes,
    ).toBe(0);
  });

  it("applies the person's late mark grace at check-in (T-2149, NEW-018)", async () => {
    // 15 minutes after the start: on time with a 15-minute grace, all 15 minutes late with a 14-minute one.
    const within = mock();
    await service(within, 15).checkIn(caller(), NOW);
    expect(
      within.attendanceDay.create.mock.calls[0]?.[0].data.lateMinutes,
    ).toBe(0);
    const past = mock();
    await service(past, 14).checkIn(caller(), NOW);
    expect(past.attendanceDay.create.mock.calls[0]?.[0].data.lateMinutes).toBe(
      15,
    );
  });

  it('returns the day as the check-in button shows it', async () => {
    const prisma = mock({ todayRecord: row() });
    const result = await service(prisma).checkIn(caller(), NOW);
    expect(result).toMatchObject({
      day: '2026-10-13',
      shiftStart: '09:30',
      shiftEnd: '18:30',
      status: 'CHECKED_IN',
      record: { id: 'a1', checkOutAt: null, lateMinutes: 15 },
    });
  });

  it('is 409 when the caller already checked in today, and writes nothing', async () => {
    const prisma = mock({ existing: { id: 'a1' } });
    await expect(service(prisma).checkIn(caller(), NOW)).rejects.toThrow(
      new ConflictException('You have already checked in today.'),
    );
    expect(prisma.attendanceDay.create).not.toHaveBeenCalled();
  });

  it('looks for an existing row of this person and this day only', async () => {
    const prisma = mock();
    await service(prisma).checkIn(caller(), NOW);
    expect(prisma.attendanceDay.findFirst.mock.calls[0]?.[0].where).toEqual({
      userId: ME,
      day: new Date('2026-10-13T00:00:00.000Z'),
    });
  });

  it('gives a racing second click the same 409 (unique index on person and day)', async () => {
    const prisma = mock({
      create: vi.fn().mockRejectedValue(prismaError('P2002')),
    });
    await expect(service(prisma).checkIn(caller(), NOW)).rejects.toThrow(
      new ConflictException('You have already checked in today.'),
    );
  });

  it('rethrows any other database error untouched', async () => {
    const boom = prismaError('P2003');
    const prisma = mock({ create: vi.fn().mockRejectedValue(boom) });
    await expect(service(prisma).checkIn(caller(), NOW)).rejects.toBe(boom);
  });

  it('records no lateness for the Owner, who is never held to a shift', async () => {
    const prisma = mock();
    await service(prisma).checkIn(caller('BOSS'), NOW);
    expect(
      prisma.attendanceDay.create.mock.calls[0]?.[0].data.lateMinutes,
    ).toBeNull();
  });

  it('records no lateness when no shift is set', async () => {
    const prisma = mock({ shift: NO_SHIFT });
    await service(prisma).checkIn(caller(), NOW);
    expect(
      prisma.attendanceDay.create.mock.calls[0]?.[0].data.lateMinutes,
    ).toBeNull();
  });

  it('counts the after-midnight part of a night shift on the day it started', async () => {
    // 02:00 India on the 13th is inside the 22:00 to 06:00 shift that began on the 12th.
    const prisma = mock({ shift: NIGHT_SHIFT });
    await service(prisma).checkIn(caller(), new Date('2026-10-12T20:30:00Z'));
    const data = prisma.attendanceDay.create.mock.calls[0]?.[0].data;
    expect(data.day).toEqual(new Date('2026-10-12T00:00:00.000Z'));
    // Four hours after the 22:00 start.
    expect(data.lateMinutes).toBe(240);
  });

  it('judges the day by India time, not UTC (19:00 UTC on the 12th is 00:30 on the 13th)', async () => {
    const prisma = mock({ shift: NO_SHIFT });
    await service(prisma).checkIn(caller(), new Date('2026-10-12T19:00:00Z'));
    expect(prisma.attendanceDay.create.mock.calls[0]?.[0].data.day).toEqual(
      new Date('2026-10-13T00:00:00.000Z'),
    );
  });

  it('is 404 for an archived or missing caller, and reads only an unarchived person', async () => {
    const prisma = mock({ shift: null });
    await expect(service(prisma).checkIn(caller(), NOW)).rejects.toThrow(
      NotFoundException,
    );
    expect(prisma.user.findFirst.mock.calls[0]?.[0].where).toEqual({
      id: ME,
      archivedAt: null,
    });
    expect(prisma.attendanceDay.create).not.toHaveBeenCalled();
  });
});

describe('AttendanceService breaks (T-798)', () => {
  it('starts a break on the open row of the current business day', async () => {
    const prisma = mock({ existing: { id: 'a1', checkOutAt: null } });
    await service(prisma).startBreak(caller(), NOW);
    expect(prisma.attendanceDay.findFirst.mock.calls[0]?.[0].where).toEqual({
      userId: ME,
      day: new Date('2026-10-13T00:00:00.000Z'),
      checkOutAt: null,
    });
    expect(prisma.attendanceBreak.create).toHaveBeenCalledWith({
      data: { attendanceDayId: 'a1', startedAt: NOW, category: 'BREAK' },
      select: { id: true },
    });
  });

  it('is 409 to start a break before a check-in, and writes nothing', async () => {
    const prisma = mock({ existing: null });
    await expect(service(prisma).startBreak(caller(), NOW)).rejects.toThrow(
      new ConflictException('Check in before you start a break.'),
    );
    expect(prisma.attendanceBreak.create).not.toHaveBeenCalled();
  });

  it('is 409 to start a second break (the partial unique index refuses it)', async () => {
    const prisma = mock({
      existing: { id: 'a1', checkOutAt: null },
      createBreak: vi.fn().mockRejectedValue(prismaError('P2002')),
    });
    await expect(service(prisma).startBreak(caller(), NOW)).rejects.toThrow(
      new ConflictException('You are already on a break.'),
    );
  });

  it('ends the open break with a guarded update', async () => {
    const prisma = mock({ existing: { id: 'a1', checkOutAt: null } });
    await service(prisma).endBreak(caller(), NOW);
    expect(prisma.attendanceBreak.updateMany).toHaveBeenCalledWith({
      where: { attendanceDayId: 'a1', endedAt: null },
      data: { endedAt: NOW },
    });
  });

  it.each([
    ['no open check-in', null, 1],
    ['no open break', { id: 'a1', checkOutAt: null }, 0],
  ])('is 409 to end a break with %s', async (_, existing, breakEnded) => {
    const prisma = mock({ existing, breakEnded });
    await expect(service(prisma).endBreak(caller(), NOW)).rejects.toThrow(
      new ConflictException('You are not on a break.'),
    );
  });

  it("shows the open break on the caller's day", async () => {
    const started = new Date('2026-10-13T05:00:00Z');
    const prisma = mock({
      existing: { id: 'a1', checkOutAt: null },
      todayRecord: row(),
      openBreak: { startedAt: started },
    });
    const result = await service(prisma).startBreak(caller(), NOW);
    expect(result.breakStartedAt).toBe(started.toISOString());
  });

  it('ends an open break together with the day at check-out', async () => {
    const prisma = mock({ existing: { id: 'a1', checkOutAt: null } });
    await service(prisma).checkOut(caller(), NOW);
    expect(prisma.attendanceBreak.updateMany).toHaveBeenCalledWith({
      where: { attendanceDayId: 'a1', endedAt: null },
      data: { endedAt: NOW },
    });
  });
});

describe('AttendanceService.checkOut', () => {
  it("stamps the open row of the caller's day with now", async () => {
    const prisma = mock({ existing: { id: 'a1', checkOutAt: null } });
    await service(prisma).checkOut(caller(), NOW);
    // Guarded on the row still being open, so a second click cannot overwrite it.
    expect(prisma.attendanceDay.updateMany).toHaveBeenCalledWith({
      where: { id: 'a1', checkOutAt: null },
      data: { checkOutAt: NOW },
    });
  });

  it('returns CHECKED_OUT with the minutes worked', async () => {
    const out = new Date('2026-10-13T12:45:00Z');
    const prisma = mock({
      existing: { id: 'a1', checkOutAt: null },
      todayRecord: row({ checkOutAt: out }),
    });
    const result = await service(prisma).checkOut(caller(), out);
    expect(result.status).toBe('CHECKED_OUT');
    // 04:15 to 12:45 UTC is 8 hours 30 minutes.
    expect(result.record?.workedMinutes).toBe(510);
  });

  it('is 409 before a check-in today, and changes nothing', async () => {
    const prisma = mock({ existing: null });
    await expect(service(prisma).checkOut(caller(), NOW)).rejects.toThrow(
      new ConflictException("You haven't checked in today. Check in first."),
    );
    expect(prisma.attendanceDay.updateMany).not.toHaveBeenCalled();
  });

  it('is 409 after the caller already checked out (the guarded update matched nothing)', async () => {
    const prisma = mock({
      existing: { id: 'a1', checkOutAt: new Date('2026-10-13T11:00:00Z') },
      updated: 0,
    });
    await expect(service(prisma).checkOut(caller(), NOW)).rejects.toThrow(
      new ConflictException('You have already checked out today.'),
    );
  });

  it('closes the day the shift started on, not the calendar day, after midnight on a night shift', async () => {
    const prisma = mock({
      shift: NIGHT_SHIFT,
      existing: { id: 'a9', checkOutAt: null },
    });
    await service(prisma).checkOut(
      caller(),
      new Date('2026-10-12T22:30:00Z'), // 04:00 India on the 13th
    );
    // 04:00 is inside the shift that began on the 12th, so that is "today"; the 11th is the bound.
    expect(prisma.attendanceDay.findFirst.mock.calls[0]?.[0].where).toEqual({
      userId: ME,
      OR: [
        { day: new Date('2026-10-12T00:00:00.000Z') },
        { day: new Date('2026-10-11T00:00:00.000Z'), checkOutAt: null },
      ],
    });
  });

  it("closes last evening's row of a night shift when checking out after the shift ended, next morning", async () => {
    // 07:00 India on the 13th: the shift ended at 06:00, so the attendance day is the 13th.
    const out = new Date('2026-10-13T01:30:00Z');
    const checkInAt = new Date('2026-10-12T16:30:00Z'); // 22:00 India on the 12th
    const open = row({ day: new Date('2026-10-12T00:00:00.000Z'), checkInAt });
    const prisma = mock({
      shift: NIGHT_SHIFT,
      existing: { id: 'n1', checkOutAt: null },
      todayRecord: { ...open, checkOutAt: out },
    });
    const result = await service(prisma).checkOut(caller(), out);
    expect(prisma.attendanceDay.findFirst.mock.calls[0]?.[0]).toMatchObject({
      where: {
        userId: ME,
        OR: [
          { day: new Date('2026-10-13T00:00:00.000Z') },
          { day: new Date('2026-10-12T00:00:00.000Z'), checkOutAt: null },
        ],
      },
      orderBy: { day: 'desc' },
    });
    expect(prisma.attendanceDay.updateMany).toHaveBeenCalledWith({
      where: { id: 'n1', checkOutAt: null },
      data: { checkOutAt: out },
    });
    // The answer is the row that was closed, on its own day, with the whole night counted.
    expect(result).toMatchObject({ day: '2026-10-12', status: 'CHECKED_OUT' });
    expect(result.record?.workedMinutes).toBe(540);
  });

  it("closes yesterday's open row of a day shift left open overnight", async () => {
    const out = new Date('2026-10-14T01:30:00Z'); // 07:00 India on the 14th
    const prisma = mock({
      existing: { id: 'd1', checkOutAt: null },
      todayRecord: row({ checkOutAt: out }), // the row of the 13th, checked in 09:45
    });
    const result = await service(prisma).checkOut(caller(), out);
    expect(prisma.attendanceDay.findFirst.mock.calls[0]?.[0].where).toEqual({
      userId: ME,
      OR: [
        { day: new Date('2026-10-14T00:00:00.000Z') },
        { day: new Date('2026-10-13T00:00:00.000Z'), checkOutAt: null },
      ],
    });
    expect(result).toMatchObject({ day: '2026-10-13', status: 'CHECKED_OUT' });
    // 04:15 UTC on the 13th to 01:30 UTC on the 14th.
    expect(result.record?.workedMinutes).toBe(21 * 60 + 15);
  });

  it('never looks further back than the previous attendance day (an older open row is 409)', async () => {
    // Two days back (the 11th, for the 13th) matches neither the day nor the open row of the 12th.
    const prisma = mock({ existing: null });
    await expect(service(prisma).checkOut(caller(), NOW)).rejects.toThrow(
      new ConflictException("You haven't checked in today. Check in first."),
    );
    const where = prisma.attendanceDay.findFirst.mock.calls[0]?.[0].where;
    expect(JSON.stringify(where)).not.toContain('2026-10-11');
    expect(prisma.attendanceDay.updateMany).not.toHaveBeenCalled();
  });

  it("closes the newest matching row: today's, not an older open one", async () => {
    // The query orders newest first, and the update touches only the row it returned.
    const prisma = mock({ existing: { id: 'today-row', checkOutAt: null } });
    await service(prisma).checkOut(caller(), NOW);
    expect(prisma.attendanceDay.findFirst.mock.calls[0]?.[0].orderBy).toEqual({
      day: 'desc',
    });
    expect(prisma.attendanceDay.updateMany).toHaveBeenCalledWith({
      where: { id: 'today-row', checkOutAt: null },
      data: { checkOutAt: NOW },
    });
  });

  it('is 409 when the previous-day row was closed by a racing second click', async () => {
    const prisma = mock({
      shift: NIGHT_SHIFT,
      existing: { id: 'n1', checkOutAt: null },
      updated: 0,
    });
    await expect(
      service(prisma).checkOut(caller(), new Date('2026-10-13T01:30:00Z')),
    ).rejects.toThrow(
      new ConflictException('You have already checked out today.'),
    );
  });
});

describe('AttendanceService.checkOut: active-hours shortfall (T-1634, T-1726)', () => {
  const OUT_AFTER_4H = new Date('2026-10-13T08:15:00Z'); // 4 hours after NOW
  const MANAGER = '3b2a1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d';
  function withTarget(
    target: number,
    reportsTo: { id: string; archivedAt: Date | null } | null = {
      id: MANAGER,
      archivedAt: null,
    },
  ) {
    const prisma = mock({
      existing: { id: 'a1', checkOutAt: null },
      todayRecord: {
        ...row({ checkOutAt: OUT_AFTER_4H }),
        user: { name: 'Deepa', reportsTo },
      } as ReturnType<typeof row>,
    });
    const create = vi.fn().mockResolvedValue({ id: 's1' });
    const createMany = vi.fn().mockResolvedValue({ count: 1 });
    Object.assign(prisma, {
      attendanceShortfall: { create },
      notification: { createMany },
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
    });
    prisma.user.findMany.mockResolvedValue([
      { id: MANAGER, mutedNotificationKinds: [] },
    ]);
    const svc = new AttendanceService(
      prisma as unknown as PrismaService,
      {
        rules: vi.fn().mockResolvedValue({
          weeklyOffs: [],
          weeklyOffScopes: [],
          holidays: new Map(),
        }),
      } as unknown as LeavePolicyService,
      {
        get: vi.fn().mockResolvedValue(target),
      } as unknown as AppSettingsService,
      rulesOf(target),
    );
    return { prisma, create, createMany, svc };
  }

  it('raises a pending shortfall for the minutes missing under the target', async () => {
    const { create, svc } = withTarget(7 * 60);
    await svc.checkOut(caller(), OUT_AFTER_4H);
    expect(create).toHaveBeenCalledTimes(1);
    // Only the facts: no status and no decision, so the row starts PENDING by default.
    expect(create.mock.calls[0]?.[0].data).toEqual({
      attendanceDayId: 'a1',
      targetMinutes: 420,
      shortMinutes: 180,
    });
  });

  it('never makes a half day on its own: check-out writes only the check-out time', async () => {
    const { prisma, svc } = withTarget(7 * 60);
    await svc.checkOut(caller(), OUT_AFTER_4H);
    expect(prisma.attendanceDay.updateMany).toHaveBeenCalledWith({
      where: { id: 'a1', checkOutAt: null },
      data: { checkOutAt: OUT_AFTER_4H },
    });
  });

  it('tells the assigned manager, and only the manager, when the shortfall is raised (ORG-060)', async () => {
    const { createMany, svc } = withTarget(7 * 60);
    await svc.checkOut(caller(), OUT_AFTER_4H);
    expect(createMany).toHaveBeenCalledTimes(1);
    const data = createMany.mock.calls[0]?.[0].data;
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({
      userId: MANAGER,
      kind: 'SHORTFALL_RAISED',
    });
    expect(data[0].message).toContain('Deepa');
    expect(data[0].message).toContain('3h under');
  });

  it('tells nobody when the person has no manager or the manager is archived', async () => {
    const none = withTarget(7 * 60, null);
    await none.svc.checkOut(caller(), OUT_AFTER_4H);
    expect(none.create).toHaveBeenCalledTimes(1);
    expect(none.createMany).not.toHaveBeenCalled();
    const archived = withTarget(7 * 60, {
      id: MANAGER,
      archivedAt: new Date('2026-09-01T00:00:00Z'),
    });
    await archived.svc.checkOut(caller(), OUT_AFTER_4H);
    expect(archived.createMany).not.toHaveBeenCalled();
  });

  it('keeps the shortfall and does not fail check-out when the notice cannot be written', async () => {
    const { createMany, create, svc } = withTarget(7 * 60);
    createMany.mockRejectedValueOnce(new Error('db down'));
    await expect(svc.checkOut(caller(), OUT_AFTER_4H)).resolves.toBeDefined();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('sends no notice when the target is met, off (0) or the day is already raised', async () => {
    const met = withTarget(4 * 60);
    await met.svc.checkOut(caller(), OUT_AFTER_4H);
    expect(met.createMany).not.toHaveBeenCalled();
    const dup = withTarget(7 * 60);
    dup.create.mockRejectedValueOnce(prismaError('P2002'));
    await dup.svc.checkOut(caller(), OUT_AFTER_4H);
    expect(dup.createMany).not.toHaveBeenCalled();
  });

  it('raises nothing when the target is met or switched off (0)', async () => {
    const met = withTarget(4 * 60);
    await met.svc.checkOut(caller(), OUT_AFTER_4H);
    expect(met.create).not.toHaveBeenCalled();
    const off = withTarget(0);
    await off.svc.checkOut(caller(), OUT_AFTER_4H);
    expect(off.create).not.toHaveBeenCalled();
  });
});

describe('AttendanceService.creditImportedCompOff (T-2318, D-22318)', () => {
  const DAY = '2026-10-13';
  const IMPORTED = (over: { checkOutAt?: Date | null } = {}) => ({
    id: 'a1',
    day: new Date(`${DAY}T00:00:00.000Z`),
    checkInAt: new Date('2026-10-13T03:30:00Z'),
    checkOutAt:
      over.checkOutAt === undefined
        ? new Date('2026-10-13T13:30:00Z')
        : over.checkOutAt,
    checkOutBySignOut: false,
    breaks: [] as { startedAt: Date; endedAt: Date | null }[],
    compOffCredit: null,
    user: {
      id: ME,
      department: null,
      employeeType: null,
      name: 'Deepa',
      agencyId: caller().agencyId,
      shiftStartMinute: DAY_SHIFT.shiftStartMinute,
      shiftEndMinute: DAY_SHIFT.shiftEndMinute,
      reportsTo: null,
    },
  });
  function setup(
    rows: ReturnType<typeof IMPORTED>[],
    holidays: [string, { name: string; departments: string[] }][],
    count = 1,
  ) {
    const prisma = mock();
    prisma.attendanceDay.findMany.mockResolvedValue(rows);
    const createMany = vi.fn().mockResolvedValue({ count });
    Object.assign(prisma, { compOffCredit: { createMany } });
    const svc = new AttendanceService(
      prisma as unknown as PrismaService,
      {
        agencyRules: vi.fn().mockResolvedValue({
          weeklyOffs: [],
          weeklyOffScopes: [],
          holidays: new Map(holidays),
        }),
      } as unknown as LeavePolicyService,
      { get: vi.fn().mockResolvedValue(10) } as unknown as AppSettingsService,
      rulesOf(10),
    );
    return { createMany, svc };
  }
  const days = [{ userId: ME, day: DAY }];

  it('writes one credit for a checked-out day on a holiday', async () => {
    const { createMany, svc } = setup(
      [IMPORTED()],
      [[DAY, { name: 'Founders day', departments: [] }]],
    );
    expect(await svc.creditImportedCompOff(days)).toBe(1);
    expect(createMany).toHaveBeenCalledTimes(1);
    const arg = createMany.mock.calls[0]?.[0];
    expect(arg.skipDuplicates).toBe(true);
    expect(arg.data[0]).toMatchObject({
      attendanceDayId: 'a1',
      holidayName: 'Founders day',
      halfDays: 2,
      workedMinutes: 600,
    });
  });

  it('writes none for a day off the holidays, one with no check-out or an empty list', async () => {
    const plain = setup([IMPORTED()], []);
    expect(await plain.svc.creditImportedCompOff(days)).toBe(0);
    expect(plain.createMany).not.toHaveBeenCalled();
    const open = setup([], [[DAY, { name: 'Founders day', departments: [] }]]);
    expect(await open.svc.creditImportedCompOff(days)).toBe(0);
    expect(open.createMany).not.toHaveBeenCalled();
    expect(await open.svc.creditImportedCompOff([])).toBe(0);
  });

  it('writes none for a holiday of another department', async () => {
    const other = setup(
      [IMPORTED()],
      [[DAY, { name: 'Sales day', departments: ['sales'] }]],
    );
    expect(await other.svc.creditImportedCompOff(days)).toBe(0);
    expect(other.createMany).not.toHaveBeenCalled();
  });

  it('still credits the other days when one write fails', async () => {
    const { createMany, svc } = setup(
      [IMPORTED(), { ...IMPORTED(), id: 'a2' }],
      [[DAY, { name: 'Founders day', departments: [] }]],
    );
    createMany.mockRejectedValueOnce(new Error('db down'));
    expect(await svc.creditImportedCompOff(days)).toBe(1);
    expect(createMany).toHaveBeenCalledTimes(2);
    expect(createMany.mock.calls[1]?.[0].data[0].attendanceDayId).toBe('a2');
  });

  it('counts nothing when the credit already exists (duplicate) and never throws', async () => {
    const dup = setup(
      [IMPORTED()],
      [[DAY, { name: 'Founders day', departments: [] }]],
      0,
    );
    expect(await dup.svc.creditImportedCompOff(days)).toBe(0);
    dup.createMany.mockRejectedValueOnce(new Error('db down'));
    expect(await dup.svc.creditImportedCompOff(days)).toBe(0);
  });
});

describe('AttendanceService.today', () => {
  it('is ON_LEAVE with no record when approved leave covers the day', async () => {
    const prisma = mock({ onLeave: true });
    // `today` reads the record first: no mocked "existing" call is consumed here.
    prisma.attendanceDay.findFirst.mockReset().mockResolvedValue(null);
    const result = await service(prisma).today(caller(), NOW);
    expect(result).toMatchObject({
      status: 'ON_LEAVE',
      record: null,
      day: '2026-10-13',
    });
  });

  it('is NOT_CHECKED_IN otherwise, and null shift times when none is set', async () => {
    const prisma = mock({ shift: NO_SHIFT });
    prisma.attendanceDay.findFirst.mockReset().mockResolvedValue(null);
    const result = await service(prisma).today(caller(), NOW);
    expect(result).toMatchObject({
      status: 'NOT_CHECKED_IN',
      shiftStart: null,
      shiftEnd: null,
    });
  });

  it("after a night shift ended, reports last evening's open row so it can be checked out", async () => {
    const open = row({
      day: new Date('2026-10-12T00:00:00.000Z'),
      checkInAt: new Date('2026-10-12T16:30:00Z'),
    });
    const prisma = mock({ shift: NIGHT_SHIFT });
    prisma.attendanceDay.findFirst.mockReset().mockResolvedValue(open);
    const result = await service(prisma).today(
      caller(),
      new Date('2026-10-13T01:30:00Z'), // 07:00 India, outside 22:00 to 06:00
    );
    expect(prisma.attendanceDay.findFirst.mock.calls[0]?.[0].where).toEqual({
      userId: ME,
      OR: [
        { day: new Date('2026-10-13T00:00:00.000Z') },
        { day: new Date('2026-10-12T00:00:00.000Z'), checkOutAt: null },
      ],
    });
    expect(result).toMatchObject({ day: '2026-10-12', status: 'CHECKED_IN' });
    expect(result.record?.checkOutAt).toBeNull();
  });

  it('shows today as not checked in when nothing is open, even outside the shift', async () => {
    const prisma = mock({ shift: NIGHT_SHIFT });
    prisma.attendanceDay.findFirst.mockReset().mockResolvedValue(null);
    const result = await service(prisma).today(
      caller(),
      new Date('2026-10-13T01:30:00Z'),
    );
    expect(result).toMatchObject({
      day: '2026-10-13',
      status: 'NOT_CHECKED_IN',
      record: null,
    });
  });

  it('inside the shift looks at today only, so a new day offers Check in', async () => {
    const prisma = mock();
    prisma.attendanceDay.findFirst.mockReset().mockResolvedValue(null);
    // 09:45 India on a 09:30 to 18:30 shift, with yesterday possibly still open.
    await service(prisma).today(caller(), NOW);
    expect(prisma.attendanceDay.findFirst.mock.calls[0]?.[0].where).toEqual({
      userId: ME,
      day: new Date('2026-10-13T00:00:00.000Z'),
    });
  });

  it('for the Owner and anyone with no shift looks at today only', async () => {
    const prisma = mock({ shift: NO_SHIFT });
    prisma.attendanceDay.findFirst.mockReset().mockResolvedValue(null);
    await service(prisma).today(caller('BOSS'), NOW);
    expect(prisma.attendanceDay.findFirst.mock.calls[0]?.[0].where).toEqual({
      userId: ME,
      day: new Date('2026-10-13T00:00:00.000Z'),
    });
  });

  it('a check-in wins over approved leave', async () => {
    const prisma = mock({ onLeave: true });
    prisma.attendanceDay.findFirst.mockReset().mockResolvedValue(row());
    const result = await service(prisma).today(caller(), NOW);
    expect(result.status).toBe('CHECKED_IN');
  });
});

describe('AttendanceService.list: scope wiring', () => {
  const query = (over: Partial<ListAttendanceQuery> = {}) =>
    ({ page: 1, pageSize: 20, ...over }) as ListAttendanceQuery;

  /** The where passed to `findMany`, and the same one `count` got. */
  async function run(role: Role, over: Partial<ListAttendanceQuery> = {}) {
    const prisma = mock();
    await service(prisma).list(caller(role), query(over));
    const findMany = prisma.attendanceDay.findMany.mock.calls[0]?.[0];
    const count = prisma.attendanceDay.count.mock.calls[0]?.[0];
    return { prisma, findMany, count };
  }

  it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
    'a %s gets attendanceScope as the first AND clause, the same for the rows and the count',
    async (role) => {
      const { findMany, count } = await run(role);
      expect(findMany.where.AND[0]).toEqual(attendanceScope(caller(role)));
      expect(count.where).toEqual(findMany.where);
    },
  );

  it('a Recruiter is limited to their own days', async () => {
    const { findMany } = await run('RECRUITER');
    expect(findMany.where.AND[0]).toEqual({ user: { id: ME } });
  });

  it('a userId filter narrows next to the scope and never replaces it', async () => {
    const { findMany } = await run('RECRUITER', { userId: OTHER });
    expect(findMany.where.AND).toEqual([
      { user: { id: ME } },
      { userId: OTHER },
    ]);
  });

  it('bounds the day by from and to, both inclusive', async () => {
    const { findMany } = await run('BOSS', {
      from: '2026-10-01',
      to: '2026-10-31',
    });
    expect(findMany.where.AND).toContainEqual({
      day: { gte: new Date('2026-10-01T00:00:00.000Z') },
    });
    expect(findMany.where.AND).toContainEqual({
      day: { lte: new Date('2026-10-31T00:00:00.000Z') },
    });
  });

  it('searches the person by name, case-insensitively', async () => {
    const { findMany } = await run('BOSS', { q: 'dee' });
    expect(findMany.where.AND).toContainEqual({
      user: { name: { contains: 'dee', mode: 'insensitive' } },
    });
  });

  it('pages on the server, newest first with a stable tie-break', async () => {
    const { findMany } = await run('BOSS', { page: 3, pageSize: 10 });
    expect(findMany).toMatchObject({
      skip: 20,
      take: 10,
      orderBy: [{ day: 'desc' }, { checkInAt: 'desc' }, { id: 'asc' }],
    });
  });

  it('answers a Page with each day and its person', async () => {
    const prisma = mock();
    prisma.attendanceDay.findMany.mockResolvedValue([
      {
        ...row(),
        user: {
          agencyId: '00000000-0000-4000-8000-000000000001',
          id: ME,
          name: 'Deepa',
          role: 'RECRUITER',
        },
      },
    ]);
    prisma.attendanceDay.count.mockResolvedValue(41);
    const page = await service(prisma).list(
      caller('BOSS'),
      query({ page: 2, pageSize: 1 }),
    );
    expect(page).toMatchObject({ total: 41, page: 2, pageSize: 1 });
    expect(page.items).toEqual([
      {
        id: 'a1',
        day: '2026-10-13',
        checkInAt: NOW.toISOString(),
        checkOutAt: null,
        lateMinutes: 15,
        workedMinutes: null,
        breakMinutes: 0,
        breakExcessMinutes: 0,
        // Only the summary fields: the policy fields read for the person's rules (T-2149) are not returned.
        person: {
          id: ME,
          name: 'Deepa',
          role: 'RECRUITER',
        },
      },
    ]);
  });
});

describe('AttendanceService.team: scope wiring', () => {
  const query = (over: Partial<TeamAttendanceQuery> = {}) =>
    ({ page: 1, pageSize: 20, ...over }) as TeamAttendanceQuery;

  it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
    'a %s lists attendancePeopleScope people who are not archived',
    async (role) => {
      const prisma = mock();
      await service(prisma).team(caller(role), query(), NOW);
      const findMany = prisma.user.findMany.mock.calls[0]?.[0];
      expect(findMany.where.AND).toEqual([
        attendancePeopleScope(caller(role)),
        { archivedAt: null },
      ]);
      expect(prisma.user.count.mock.calls[0]?.[0].where).toEqual(
        findMany.where,
      );
    },
  );

  it('defaults to the two days that can be open now: today in India, and yesterday for an overnight shift (T-2507)', async () => {
    const prisma = mock();
    // 19:00 UTC on the 12th is already the 13th in India.
    await service(prisma).team(
      caller('BOSS'),
      query(),
      new Date('2026-10-12T19:00:00Z'),
    );
    const select = prisma.user.findMany.mock.calls[0]?.[0].select;
    const yesterday = new Date('2026-10-12T00:00:00.000Z');
    const today = new Date('2026-10-13T00:00:00.000Z');
    expect(select.attendanceDays.where).toEqual({
      day: { gte: yesterday, lte: today },
    });
    expect(select.leaveRequests.where).toEqual({
      status: 'APPROVED',
      startDate: { lte: today },
      endDate: { gte: yesterday },
    });
  });

  it('reads the day asked for, and filters by name', async () => {
    const prisma = mock();
    await service(prisma).team(
      caller('BOSS'),
      query({ date: '2026-09-01', q: 'dee' }),
      NOW,
    );
    const args = prisma.user.findMany.mock.calls[0]?.[0];
    expect(args.select.attendanceDays.where).toEqual({
      day: {
        gte: new Date('2026-09-01T00:00:00.000Z'),
        lte: new Date('2026-09-01T00:00:00.000Z'),
      },
    });
    expect(args.where.AND).toContainEqual({
      name: { contains: 'dee', mode: 'insensitive' },
    });
  });

  const leaveOn = (day: string) => ({
    startDate: new Date(`${day}T00:00:00.000Z`),
    endDate: new Date(`${day}T00:00:00.000Z`),
    startHalf: false,
    endHalf: false,
  });

  it("shows each person's own business day after midnight, and the asked day as it is (T-2507)", async () => {
    // 02:00 in India on 14 Oct: the overnight shift is still on the 13th, everyone else is on the 14th.
    const at = new Date('2026-10-13T20:30:00Z');
    const yesterday = row({ day: new Date('2026-10-13T00:00:00.000Z') });
    const person = (id: string, over: object) => ({
      id,
      name: `Deepa ${id}`,
      role: 'RECRUITER',
      attendanceDays: [yesterday],
      leaveRequests: [],
      ...over,
    });
    const night = { shiftStartMinute: 22 * 60, shiftEndMinute: 6 * 60 };
    const prisma = mock();
    prisma.user.findMany.mockResolvedValue([
      person('night', night),
      person('day', DAY_SHIFT),
      person('nightLeave', {
        ...night,
        attendanceDays: [],
        leaveRequests: [leaveOn('2026-10-13')],
      }),
      person('dayLeave', {
        ...DAY_SHIFT,
        attendanceDays: [],
        leaveRequests: [leaveOn('2026-10-13')],
      }),
    ]);
    const statuses = async (over: Partial<TeamAttendanceQuery>) =>
      (await service(prisma).team(caller('BOSS'), query(over), at)).items.map(
        (i) => i.status,
      );
    expect(await statuses({})).toEqual([
      'CHECKED_IN',
      'NOT_CHECKED_IN',
      'ON_LEAVE',
      'NOT_CHECKED_IN',
    ]);
    expect(await statuses({ date: '2026-10-13' })).toEqual([
      'CHECKED_IN',
      'CHECKED_IN',
      'ON_LEAVE',
      'ON_LEAVE',
    ]);
  });

  it('shows each person as checked in, checked out, on leave or not in', async () => {
    const person = (id: string, over: object) => ({
      id,
      name: `Deepa ${id}`,
      role: 'RECRUITER',
      ...DAY_SHIFT,
      attendanceDays: [],
      leaveRequests: [],
      ...over,
    });
    const prisma = mock();
    prisma.user.findMany.mockResolvedValue([
      person('in', { attendanceDays: [row()] }),
      person('out', {
        attendanceDays: [row({ checkOutAt: new Date('2026-10-13T12:00:00Z') })],
      }),
      person('leave', { leaveRequests: [leaveOn('2026-10-13')] }),
      person('none', { ...NO_SHIFT }),
    ]);
    prisma.user.count.mockResolvedValue(4);
    const page = await service(prisma).team(caller('BOSS'), query(), NOW);
    expect(
      page.items.map((i) => [i.person.id, i.status, i.shiftStart]),
    ).toEqual([
      ['in', 'CHECKED_IN', '09:30'],
      ['out', 'CHECKED_OUT', '09:30'],
      ['leave', 'ON_LEAVE', '09:30'],
      ['none', 'NOT_CHECKED_IN', null],
    ]);
    expect(page.total).toBe(4);
    expect(page.items[0]?.person).toEqual({
      id: 'in',
      name: 'Deepa in',
      role: 'RECRUITER',
    });
  });
});

describe('AttendanceService.month: scope wiring', () => {
  const query = (over: Partial<MonthAttendanceQuery> = {}) =>
    ({ month: '2026-10', ...over }) as MonthAttendanceQuery;

  it("is 404 when the person is outside the caller's attendancePeopleScope", async () => {
    const prisma = mock();
    prisma.user.findFirst.mockResolvedValue(null);
    await expect(
      service(prisma).month(caller('RECRUITER'), query({ userId: OTHER }), NOW),
    ).rejects.toThrow(new NotFoundException('This person was not found.'));
    expect(prisma.attendanceDay.findMany).not.toHaveBeenCalled();
  });

  it('looks the person up under the scope, unarchived, defaulting to the caller', async () => {
    const prisma = mock();
    prisma.user.findFirst.mockResolvedValue({
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: ME,
      name: 'Deepa',
      role: 'TL',
    });
    await service(prisma).month(caller('TL'), query(), NOW);
    expect(prisma.user.findFirst.mock.calls[0]?.[0].where.AND).toEqual([
      attendancePeopleScope(caller('TL')),
      { archivedAt: null },
      { id: ME },
    ]);
  });

  it("asks for the named person's whole month and returns one entry per calendar day", async () => {
    const prisma = mock();
    prisma.user.findFirst.mockResolvedValue({
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: OTHER,
      name: 'Deepa',
      role: 'RECRUITER',
    });
    const result = await service(prisma).month(
      caller('BOSS'),
      query({ userId: OTHER, month: '2026-02' }),
      NOW,
    );
    expect(prisma.attendanceDay.findMany.mock.calls[0]?.[0].where).toEqual({
      userId: OTHER,
      day: {
        gte: new Date('2026-02-01T00:00:00.000Z'),
        lte: new Date('2026-02-28T00:00:00.000Z'),
      },
    });
    expect(result.days).toHaveLength(28);
    expect(result.month).toBe('2026-02');
    expect(result.person.id).toBe(OTHER);
  });
});

describe('AttendanceService.autoCheckIn (T-818, D-156)', () => {
  const leaveOn = (startHalf: boolean) => ({
    startDate: new Date('2026-10-13T00:00:00.000Z'),
    endDate: new Date('2026-10-13T00:00:00.000Z'),
    startHalf,
    endHalf: false,
  });

  it("writes today's row with the late mark from the shift", async () => {
    const prisma = mock();
    await service(prisma).autoCheckIn(caller(), NOW);
    expect(prisma.attendanceDay.create).toHaveBeenCalledWith({
      data: {
        userId: ME,
        day: new Date('2026-10-13T00:00:00.000Z'),
        checkInAt: NOW,
        lateMinutes: 15,
      },
    });
  });

  it('writes nothing when the day already has a row, a checked-out one too', async () => {
    const prisma = mock({ existing: { id: 'a1', checkOutAt: new Date() } });
    await service(prisma).autoCheckIn(caller(), NOW);
    expect(prisma.attendanceDay.create).not.toHaveBeenCalled();
  });

  it('writes nothing on a whole day of approved leave', async () => {
    const prisma = mock();
    prisma.leaveRequest.findFirst.mockResolvedValue(leaveOn(false));
    await service(prisma).autoCheckIn(caller(), NOW);
    expect(prisma.attendanceDay.create).not.toHaveBeenCalled();
  });

  it('checks in on a half day of leave', async () => {
    const prisma = mock();
    prisma.leaveRequest.findFirst.mockResolvedValue(leaveOn(true));
    await service(prisma).autoCheckIn(caller(), NOW);
    expect(prisma.attendanceDay.create).toHaveBeenCalledTimes(1);
  });

  it('swallows a lost race and a database failure: the sign-in goes on', async () => {
    const lost = mock({
      create: vi.fn().mockRejectedValue(prismaError('P2002')),
    });
    await expect(
      service(lost).autoCheckIn(caller(), NOW),
    ).resolves.toBeUndefined();
    const down = mock({ create: vi.fn().mockRejectedValue(new Error('down')) });
    await expect(
      service(down).autoCheckIn(caller(), NOW),
    ).resolves.toBeUndefined();
  });
});

describe('AttendanceService.startIdleBreak (T-818, D-156)', () => {
  const open = {
    id: 'a1',
    checkOutAt: null,
    checkInAt: new Date('2026-10-13T03:30:00Z'),
  };
  const startOf = (prisma: ReturnType<typeof mock>) =>
    prisma.attendanceBreak.create.mock.calls[0]?.[0].data.startedAt;

  it('starts an automatic break at the idle time the browser reported', async () => {
    const prisma = mock({ existing: open });
    const idleSince = new Date('2026-10-13T04:00:00Z');
    await service(prisma).startIdleBreak(caller(), idleSince, NOW);
    expect(prisma.attendanceBreak.create).toHaveBeenCalledWith({
      data: { attendanceDayId: 'a1', startedAt: idleSince, auto: true },
      select: { id: true },
    });
  });

  it('holds a time before the check-in at the check-in and a future one at now', async () => {
    const early = mock({ existing: open });
    await service(early).startIdleBreak(
      caller(),
      new Date('2026-10-12T00:00:00Z'),
      NOW,
    );
    expect(startOf(early)).toEqual(open.checkInAt);
    const late = mock({ existing: open });
    await service(late).startIdleBreak(
      caller(),
      new Date('2026-10-14T00:00:00Z'),
      NOW,
    );
    expect(startOf(late)).toEqual(NOW);
  });

  it('is 409 with no open check-in or when already on a break', async () => {
    await expect(
      service(mock({ existing: null })).startIdleBreak(caller(), NOW, NOW),
    ).rejects.toThrow(
      new ConflictException('Check in before you start a break.'),
    );
    const racing = mock({
      existing: open,
      createBreak: vi.fn().mockRejectedValue(prismaError('P2002')),
    });
    await expect(
      service(racing).startIdleBreak(caller(), NOW, NOW),
    ).rejects.toThrow(new ConflictException('You are already on a break.'));
  });
});

describe('AttendanceService.today: breaks in the hours (T-818, D-156)', () => {
  it('takes break minutes out of the worked minutes after check-out', async () => {
    const checkInAt = new Date('2026-10-13T04:00:00Z');
    const checkOutAt = new Date('2026-10-13T12:00:00Z');
    // today() reads the row first, and `mock` serves `existing` for the first read.
    const record = {
      ...row({ checkInAt, checkOutAt }),
      breaks: [
        {
          startedAt: new Date('2026-10-13T06:00:00Z'),
          endedAt: new Date('2026-10-13T06:30:00Z'),
        },
        {
          startedAt: new Date('2026-10-13T08:00:00Z'),
          endedAt: new Date('2026-10-13T08:15:00Z'),
        },
      ],
    };
    const prisma = mock({
      existing: record as unknown as { id: string },
      todayRecord: record,
    });
    const result = await service(prisma).today(caller(), checkOutAt);
    expect(result.record?.workedMinutes).toBe(8 * 60 - 45);
    expect(result.record?.breakMinutes).toBe(45);
    expect(result.idleMinutes).toBe(10);
    expect(result.breakAuto).toBe(false);
  });

  it("returns the person's own inactivity threshold from their rules (T-2331)", async () => {
    const result = await service(mock(), 0, 2).today(caller(), NOW);
    expect(result.idleMinutes).toBe(2);
  });
});

describe('shortfallRaisedMessage (ORG-060)', () => {
  it('names the person, the day and the minutes missing', () => {
    expect(shortfallRaisedMessage('Deepa', '2026-10-13', 90)).toContain(
      'Deepa finished',
    );
    expect(shortfallRaisedMessage('Deepa', '2026-10-13', 90)).toContain(
      '1h 30m under',
    );
    expect(shortfallRaisedMessage('Deepa', '2026-10-13', 45)).toContain(
      '45m under',
    );
    expect(shortfallRaisedMessage('Deepa', '2026-10-13', 120)).toContain(
      '2h under',
    );
  });
});

describe('AttendanceService.checkIn: a day closed by sign-out (T-2043, D-2160)', () => {
  const AWAY = new Date('2026-10-13T03:30:00Z');
  const closed = (over: Record<string, unknown> = {}) =>
    ({
      id: 'a1',
      checkOutAt: AWAY,
      checkOutBySignOut: true,
      shortfall: null,
      compOffCredit: null,
      ...over,
    }) as { id: string; checkOutAt: Date };

  it('opens the day again and records the time away as a signed-out break', async () => {
    const prisma = mock({ existing: closed() });
    const out = await service(prisma).checkIn(caller(), NOW);
    expect(out.day).toBe('2026-10-13');
    expect(prisma.attendanceDay.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'a1',
        checkOutAt: AWAY,
        checkOutBySignOut: true,
        shortfall: null,
        compOffCredit: null,
      },
      data: { checkOutAt: null, checkOutBySignOut: false },
    });
    expect(prisma.attendanceBreak.create).toHaveBeenCalledWith({
      data: {
        attendanceDayId: 'a1',
        startedAt: AWAY,
        endedAt: NOW,
        auto: true,
        signedOut: true,
      },
      select: { id: true },
    });
    expect(prisma.attendanceDay.create).not.toHaveBeenCalled();
  });

  it('never ends the break before it started', async () => {
    const later = new Date('2026-10-13T05:00:00Z');
    const prisma = mock({ existing: closed({ checkOutAt: later }) });
    await service(prisma).checkIn(caller(), NOW);
    expect(prisma.attendanceBreak.create.mock.calls[0]?.[0].data).toMatchObject(
      { startedAt: later, endedAt: later },
    );
  });

  it.each([
    ['a manual check-out', { checkOutBySignOut: false }],
    ['a shortfall', { shortfall: { id: 's1' } }],
    ['a comp-off credit', { compOffCredit: { id: 'c1' } }],
    ['no check-out', { checkOutAt: null }],
  ])('is 409 with %s, and opens nothing', async (_name, over) => {
    const prisma = mock({ existing: closed(over) });
    await expect(service(prisma).checkIn(caller(), NOW)).rejects.toThrow(
      new ConflictException('You have already checked in today.'),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.attendanceBreak.create).not.toHaveBeenCalled();
  });

  it('is 409 when a racing sign-in opened it first, with no second break', async () => {
    const prisma = mock({ existing: closed(), updated: 0 });
    await expect(service(prisma).checkIn(caller(), NOW)).rejects.toThrow(
      ConflictException,
    );
    expect(prisma.attendanceBreak.create).not.toHaveBeenCalled();
  });
});

describe('AttendanceService.autoCheckIn: failure logging', () => {
  it('logs the error name only', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const prisma = mock();
    prisma.leaveRequest.findFirst.mockRejectedValue(
      new TypeError('secret args'),
    );
    await expect(
      service(prisma).autoCheckIn(caller(), NOW),
    ).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith('Automatic check-in failed: TypeError');
    expect(prisma.attendanceDay.create).not.toHaveBeenCalled();
    error.mockRestore();
  });
});

describe('AttendanceService.closeOnSignOut (T-2043, D-2160)', () => {
  const OPEN = { id: 'a1', checkInAt: new Date('2026-10-13T03:45:00Z') };
  function setup(
    over: {
      live?: number;
      open?: unknown;
      updated?: number;
      shift?: Shift | null;
    } = {},
  ) {
    const prisma = mock({ shift: over.shift, updated: over.updated });
    prisma.attendanceDay.findFirst.mockReset();
    prisma.attendanceDay.findFirst.mockResolvedValue(
      over.open === undefined ? OPEN : over.open,
    );
    Object.assign(prisma, {
      userSession: { count: vi.fn().mockResolvedValue(over.live ?? 0) },
    });
    return prisma as typeof prisma & {
      userSession: { count: ReturnType<typeof vi.fn> };
    };
  }

  it('does nothing while another session was in use in the last 15 minutes', async () => {
    const prisma = setup({ live: 1 });
    await service(prisma).closeOnSignOut(ME, NOW);
    expect(prisma.userSession.count).toHaveBeenCalledWith({
      where: {
        userId: ME,
        revokedAt: null,
        expiresAt: { gt: NOW },
        lastSeenAt: { gt: new Date(NOW.getTime() - 900_000) },
      },
    });
    expect(prisma.attendanceDay.findFirst).not.toHaveBeenCalled();
    expect(prisma.attendanceDay.updateMany).not.toHaveBeenCalled();
  });

  it('closes the open row at now, marked as sign-out, and ends its open break', async () => {
    const prisma = setup();
    await service(prisma).closeOnSignOut(ME, NOW);
    const find = prisma.attendanceDay.findFirst.mock.calls[0]?.[0];
    expect(find.where.checkOutAt).toBeNull();
    expect(find.where.userId).toBe(ME);
    expect(find.orderBy).toEqual({ day: 'desc' });
    expect(prisma.attendanceDay.updateMany).toHaveBeenCalledWith({
      where: { id: 'a1', checkOutAt: null },
      data: { checkOutAt: NOW, checkOutBySignOut: true },
    });
    expect(prisma.attendanceBreak.updateMany).toHaveBeenCalledWith({
      where: { attendanceDayId: 'a1', endedAt: null },
      data: { endedAt: NOW },
    });
  });

  it('does nothing without an open row or with a check-in in the future', async () => {
    const none = setup({ open: null });
    await service(none).closeOnSignOut(ME, NOW);
    expect(none.attendanceDay.updateMany).not.toHaveBeenCalled();
    const future = setup({
      open: { id: 'a1', checkInAt: new Date('2026-10-13T05:00:00Z') },
    });
    await service(future).closeOnSignOut(ME, NOW);
    expect(future.attendanceDay.updateMany).not.toHaveBeenCalled();
  });

  it('leaves the break alone when a racing check-out already closed the row', async () => {
    const prisma = setup({ updated: 0 });
    await service(prisma).closeOnSignOut(ME, NOW);
    expect(prisma.attendanceBreak.updateMany).not.toHaveBeenCalled();
  });

  it('logs the error name and goes on for an archived person', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const prisma = setup({ shift: null });
    await expect(
      service(prisma).closeOnSignOut(ME, NOW),
    ).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith(
      'Sign-out check-out failed: NotFoundException',
    );
    expect(prisma.attendanceDay.updateMany).not.toHaveBeenCalled();
    error.mockRestore();
  });
});

describe('AttendanceService.sweepShortfalls (T-2042, T-2190)', () => {
  // 13 Oct 2026, 19:30 India: the 09:30-18:30 shift is over (it ended at 13:00 UTC).
  const LATE = new Date('2026-10-13T14:00:00Z');
  const MANAGER = '3b2a1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d';
  const user = (over: Record<string, unknown> = {}) => ({
    id: ME,
    department: null,
    employeeType: null,
    name: 'Deepa',
    agencyId: caller().agencyId,
    shiftStartMinute: DAY_SHIFT.shiftStartMinute,
    shiftEndMinute: DAY_SHIFT.shiftEndMinute,
    reportsTo: { id: MANAGER, archivedAt: null },
    ...over,
  });
  const dayRow = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    day: new Date('2026-10-13T00:00:00.000Z'),
    checkInAt: new Date('2026-10-13T04:00:00Z'),
    checkOutAt: new Date('2026-10-13T08:00:00Z') as Date | null,
    checkOutBySignOut: false,
    breaks: [] as { startedAt: Date; endedAt: Date | null }[],
    compOffCredit: null,
    user: user(),
    ...over,
  });

  function setup(
    pages: unknown[][],
    opts: {
      target?: number;
      holidays?: [string, { name: string; departments: string[] }][];
      create?: ReturnType<typeof vi.fn>;
    } = {},
  ) {
    const prisma = mock();
    for (const page of pages)
      prisma.attendanceDay.findMany.mockResolvedValueOnce(page);
    const create = opts.create ?? vi.fn().mockResolvedValue({ id: 's1' });
    const createMany = vi.fn().mockResolvedValue({ count: 1 });
    const notify = vi.fn().mockResolvedValue({ count: 1 });
    Object.assign(prisma, {
      attendanceShortfall: { create },
      compOffCredit: { createMany },
      notification: { createMany: notify },
      platformNotificationEvent: { findMany: vi.fn().mockResolvedValue([]) },
      notificationEventSetting: { findMany: vi.fn().mockResolvedValue([]) },
    });
    prisma.user.findMany.mockResolvedValue([
      { id: MANAGER, mutedNotificationKinds: [] },
    ]);
    const agencyRules = vi.fn().mockResolvedValue({
      weeklyOffs: [],
      weeklyOffScopes: [],
      holidays: new Map(opts.holidays ?? []),
    });
    const svc = new AttendanceService(
      prisma as unknown as PrismaService,
      { agencyRules } as unknown as LeavePolicyService,
      { get: vi.fn() } as unknown as AppSettingsService,
      rulesOf(opts.target ?? 480),
    );
    return { prisma, svc, create, createMany, notify, agencyRules };
  }

  it('reads the last three India days of live people without a shortfall, in id pages', async () => {
    const { prisma, svc } = setup([[]]);
    expect(await svc.sweepShortfalls(LATE)).toBe(0);
    const args = prisma.attendanceDay.findMany.mock.calls[0]?.[0];
    expect(args.where).toEqual({
      day: {
        gte: new Date('2026-10-11T00:00:00.000Z'),
        lte: new Date('2026-10-13T00:00:00.000Z'),
      },
      shortfall: null,
      user: { archivedAt: null },
    });
    expect(args.orderBy).toEqual({ id: 'asc' });
    expect(args.take).toBe(500);
  });

  it('raises a shortfall of the missing minutes for a closed day and tells the manager', async () => {
    const { svc, create, notify } = setup([[dayRow('d1')]]);
    expect(await svc.sweepShortfalls(LATE)).toBe(1);
    // 04:00 to 08:00 UTC is 240 minutes against 480.
    expect(create).toHaveBeenCalledWith({
      data: { attendanceDayId: 'd1', targetMinutes: 480, shortMinutes: 240 },
      select: { id: true },
    });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(notify.mock.calls[0]?.[0])).toContain(MANAGER);
  });

  it('counts an open day only to the shift end and takes its breaks out', async () => {
    const { svc, create } = setup([
      [
        dayRow('d1', {
          checkInAt: new Date('2026-10-13T08:00:00Z'),
          checkOutAt: null,
          breaks: [
            {
              startedAt: new Date('2026-10-13T09:00:00Z'),
              endedAt: new Date('2026-10-13T09:30:00Z'),
            },
            // still open: counted only to the shift end at 13:00 UTC
            { startedAt: new Date('2026-10-13T12:30:00Z'), endedAt: null },
          ],
        }),
      ],
    ]);
    await svc.sweepShortfalls(LATE);
    // 08:00 to 13:00 is 300 minutes, less 30 and 30 of breaks.
    expect(create.mock.calls[0]?.[0].data.shortMinutes).toBe(480 - 240);
  });

  it('skips a day whose shift is not over, and an open day checked in after the shift end', async () => {
    const early = setup([[dayRow('d1')]]);
    expect(await early.svc.sweepShortfalls(NOW)).toBe(0);
    expect(early.create).not.toHaveBeenCalled();
    const after = setup([
      [
        dayRow('d2', {
          checkInAt: new Date('2026-10-13T13:30:00Z'),
          checkOutAt: null,
        }),
      ],
    ]);
    expect(await after.svc.sweepShortfalls(LATE)).toBe(0);
    expect(after.create).not.toHaveBeenCalled();
  });

  it('raises nothing on a met target or when the target is off', async () => {
    const met = setup([
      [dayRow('d1', { checkOutAt: new Date('2026-10-13T12:00:00Z') })],
    ]);
    expect(await met.svc.sweepShortfalls(LATE)).toBe(0);
    expect(met.create).not.toHaveBeenCalled();
    const off = setup([[dayRow('d1')]], { target: 0 });
    expect(await off.svc.sweepShortfalls(LATE)).toBe(0);
    expect(off.create).not.toHaveBeenCalled();
  });

  it('pages by id and stops after a short page, summing what it raised', async () => {
    const full = Array.from({ length: 500 }, (_, i) =>
      dayRow(`d${i}`, { checkOutAt: new Date('2026-10-13T12:00:00Z') }),
    );
    const { prisma, svc } = setup([full, [dayRow('tail')]]);
    expect(await svc.sweepShortfalls(LATE)).toBe(1);
    const calls = prisma.attendanceDay.findMany.mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[1]?.[0].cursor).toEqual({ id: 'd499' });
    expect(calls[1]?.[0].skip).toBe(1);
    const short = setup([full.slice(0, 499)]);
    await short.svc.sweepShortfalls(LATE);
    expect(short.prisma.attendanceDay.findMany).toHaveBeenCalledTimes(1);
  });

  it('does not count or announce a day that already has a shortfall (unique violation)', async () => {
    const { svc, notify } = setup([[dayRow('d1')]], {
      create: vi.fn().mockRejectedValue(prismaError('P2002')),
    });
    expect(await svc.sweepShortfalls(LATE)).toBe(0);
    expect(notify).not.toHaveBeenCalled();
  });

  it('logs one failing day by name only and still sweeps the next', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const create = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('secret args'))
      .mockResolvedValue({ id: 's2' });
    const { svc } = setup([[dayRow('d1'), dayRow('d2')]], { create });
    expect(await svc.sweepShortfalls(LATE)).toBe(1);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]).toEqual([
      'Could not sweep the shortfall of d1: TypeError',
    ]);
    error.mockRestore();
  });

  describe('comp-off on a holiday', () => {
    const holiday: [string, { name: string; departments: string[] }][] = [
      ['2026-10-13', { name: 'Founders day', departments: [] }],
    ];

    it('credits a closed holiday day: two half days for a full day, one under the threshold', async () => {
      const full = setup(
        [[dayRow('d1', { checkOutAt: new Date('2026-10-13T12:00:00Z') })]],
        { holidays: holiday },
      );
      await full.svc.sweepShortfalls(LATE);
      expect(full.createMany.mock.calls[0]?.[0].data[0]).toMatchObject({
        attendanceDayId: 'd1',
        holidayName: 'Founders day',
        halfDays: 2,
        workedMinutes: 480,
      });
      // 200 worked minutes is under the 270 minute (half the 9 hour shift) threshold.
      const short = setup(
        [[dayRow('d1', { checkOutAt: new Date('2026-10-13T07:20:00Z') })]],
        { holidays: holiday },
      );
      await short.svc.sweepShortfalls(LATE);
      expect(short.createMany.mock.calls[0]?.[0].data[0]).toMatchObject({
        halfDays: 1,
        workedMinutes: 200,
      });
    });

    it('credits nothing for zero worked minutes', async () => {
      const { svc, createMany } = setup(
        [
          [
            dayRow('d1', {
              checkOutAt: new Date('2026-10-13T04:00:00Z'),
            }),
          ],
        ],
        { holidays: holiday },
      );
      await svc.sweepShortfalls(LATE);
      expect(createMany).not.toHaveBeenCalled();
    });

    it('waits for the check-out of an open holiday day, and for the next day on a sign-out close', async () => {
      const open = setup([[dayRow('d1', { checkOutAt: null })]], {
        holidays: holiday,
      });
      await open.svc.sweepShortfalls(LATE);
      expect(open.createMany).not.toHaveBeenCalled();
      const signedOut = setup([[dayRow('d1', { checkOutBySignOut: true })]], {
        holidays: holiday,
      });
      await signedOut.svc.sweepShortfalls(LATE);
      expect(signedOut.createMany).not.toHaveBeenCalled();
      // The next morning the day is no longer the person's attendance day, so the sign-out close is final.
      const nextDay = setup([[dayRow('d1', { checkOutBySignOut: true })]], {
        holidays: holiday,
      });
      await nextDay.svc.sweepShortfalls(new Date('2026-10-14T05:00:00Z'));
      expect(nextDay.createMany).toHaveBeenCalledTimes(1);
    });

    it('skips a day that already has a credit, and counts no credit twice', async () => {
      const { svc, createMany } = setup(
        [[dayRow('d1', { compOffCredit: { id: 'c1' } })]],
        { holidays: holiday },
      );
      await svc.sweepShortfalls(LATE);
      expect(createMany).not.toHaveBeenCalled();
    });
  });
});

describe('AttendanceService.checkOut: failure logging', () => {
  it('logs the error name only when the shortfall check fails, and still checks out', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const prisma = mock({ existing: { id: 'a1', checkOutAt: null } });
    const svc = new AttendanceService(
      prisma as unknown as PrismaService,
      {
        rules: vi.fn().mockResolvedValue({
          weeklyOffs: [],
          weeklyOffScopes: [],
          holidays: new Map(),
        }),
      } as unknown as LeavePolicyService,
      { get: vi.fn() } as unknown as AppSettingsService,
      {
        rulesOf: vi
          .fn()
          .mockRejectedValueOnce(new TypeError('secret args'))
          .mockResolvedValue(await rulesOf(10).rulesOf('a', 'b')),
      } as unknown as AttendanceRulesService,
    );
    // dayView reads the rules once for the response, after the failing shortfall read.
    await expect(svc.checkOut(caller(), NOW)).resolves.toBeDefined();
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]).toEqual([
      'Could not raise a shortfall for a1: TypeError',
    ]);
    error.mockRestore();
  });
});

describe('AttendanceService.today: half-day leave (T-760)', () => {
  it('shows the half-day leave beside the record, the status from the record', async () => {
    const prisma = mock({ todayRecord: row() });
    prisma.leaveRequest.findFirst.mockResolvedValue({
      startDate: new Date('2026-10-13T00:00:00.000Z'),
      endDate: new Date('2026-10-13T00:00:00.000Z'),
      startHalf: true,
      endHalf: false,
    });
    prisma.attendanceDay.findFirst.mockReset();
    prisma.attendanceDay.findFirst.mockResolvedValue(row());
    const out = await service(prisma).today(caller(), NOW);
    expect(out.leaveHalf).toBe(true);
    expect(out.status).toBe('CHECKED_IN');
  });
});

describe('AttendanceService: logged failures name the error, never its message', () => {
  const error = () =>
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});

  it('logs a comp-off credit failure on check-out by name', async () => {
    const log = error();
    const prisma = mock({ existing: { id: 'a1', checkOutAt: null } });
    prisma.attendanceDay.findFirst.mockImplementation(
      (args: { select?: object }) => {
        if (args.select && 'compOffCredit' in args.select) {
          return Promise.reject(new TypeError('secret args'));
        }
        return Promise.resolve(null);
      },
    );
    await service(prisma).checkOut(caller(), NOW);
    expect(log).toHaveBeenCalledWith(
      'Could not credit comp-off for a1: TypeError',
    );
    log.mockRestore();
  });

  it('logs an imported comp-off failure by name and returns 0', async () => {
    const log = error();
    const prisma = mock();
    prisma.attendanceDay.findMany.mockRejectedValue(
      new TypeError('secret args'),
    );
    expect(
      await service(prisma).creditImportedCompOff([
        { userId: ME, day: '2026-10-13' },
      ]),
    ).toBe(0);
    expect(log.mock.calls[0]).toEqual([
      'Could not credit comp-off for imported days: TypeError',
    ]);
    log.mockRestore();
  });

  it('logs a failed manager notice by name and keeps the shortfall', async () => {
    const log = error();
    const MANAGER = '3b2a1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d';
    const prisma = mock();
    prisma.attendanceDay.findMany.mockResolvedValueOnce([
      {
        id: 'd1',
        day: new Date('2026-10-13T00:00:00.000Z'),
        checkInAt: new Date('2026-10-13T04:00:00Z'),
        checkOutAt: new Date('2026-10-13T08:00:00Z'),
        checkOutBySignOut: false,
        breaks: [],
        compOffCredit: null,
        user: {
          id: ME,
          department: null,
          employeeType: null,
          name: 'Deepa',
          agencyId: caller().agencyId,
          ...DAY_SHIFT,
          reportsTo: { id: MANAGER, archivedAt: null },
        },
      },
    ]);
    const create = vi.fn().mockResolvedValue({ id: 's1' });
    Object.assign(prisma, {
      attendanceShortfall: { create },
      compOffCredit: { createMany: vi.fn() },
    });
    // The notice reads the manager through the user table: make it fail.
    prisma.user.findMany.mockRejectedValue(new TypeError('secret args'));
    const svc = new AttendanceService(
      prisma as unknown as PrismaService,
      {
        agencyRules: vi.fn().mockResolvedValue({
          weeklyOffs: [],
          weeklyOffScopes: [],
          holidays: new Map(),
        }),
      } as unknown as LeavePolicyService,
      { get: vi.fn() } as unknown as AppSettingsService,
      rulesOf(480),
    );
    expect(await svc.sweepShortfalls(new Date('2026-10-13T14:00:00Z'))).toBe(1);
    expect(log.mock.calls).toEqual([
      ['Could not tell the manager of a shortfall: TypeError'],
    ]);
    log.mockRestore();
  });
});

describe('AttendanceService.month: leaves and holidays of the person', () => {
  it("caps the leave read at 40 and reads the holidays of the person's department", async () => {
    const prisma = mock();
    prisma.user.findFirst.mockResolvedValue({
      agencyId: '00000000-0000-4000-8000-000000000001',
      id: OTHER,
      name: 'Deepa',
      role: 'RECRUITER',
      department: 'Sales',
      employeeType: null,
      ...DAY_SHIFT,
    });
    const policyRules = vi.fn().mockResolvedValue({
      weeklyOffs: [],
      weeklyOffScopes: [],
      holidays: new Map(),
    });
    const svc = new AttendanceService(
      prisma as unknown as PrismaService,
      { rules: policyRules } as unknown as LeavePolicyService,
      { get: vi.fn() } as unknown as AppSettingsService,
      rulesOf(10),
    );
    await svc.month(
      caller('BOSS'),
      { userId: OTHER, month: '2026-10' } as MonthAttendanceQuery,
      NOW,
    );
    expect(prisma.leaveRequest.findMany.mock.calls[0]?.[0]).toMatchObject({
      where: {
        userId: OTHER,
        status: 'APPROVED',
        startDate: { lte: new Date('2026-10-31T00:00:00.000Z') },
        endDate: { gte: new Date('2026-10-01T00:00:00.000Z') },
      },
      take: 40,
    });
    expect(policyRules).toHaveBeenCalledWith(
      caller('BOSS').agencyId,
      '2026-10-01',
      '2026-10-31',
      // The whole person, so their weekly offs resolve by employee, group and department (T-2331a).
      expect.objectContaining({
        id: OTHER,
        department: 'Sales',
        employeeType: null,
      }),
    );
  });
});
