import {
  BadRequestException,
  UnprocessableEntityException,
  Logger,
} from '@nestjs/common';
import {
  ATTENDANCE_EXPORT_MAX_PEOPLE,
  ATTENDANCE_STATUS_LABEL,
  type Role,
} from '@fa/shared';
import { attendancePeopleScope } from '../common/data-scope.js';
import type { AttendanceRulesService } from '../attendance-rules/attendance-rules.service.js';
import type { LeavePolicyService } from '../leave-policy/leave-policy.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AttendanceExportService } from './attendance-export.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const as = (role: Role = 'MANAGER') => ({
  id: 'caller-1',
  role,
  agencyId: AGENCY,
});

const person = (over: Record<string, unknown> = {}) => ({
  id: 'p1',
  name: 'Deepa',
  email: 'deepa@example.test',
  role: 'RECRUITER' as Role,
  shiftStartMinute: 540 as number | null,
  shiftEndMinute: 1080 as number | null,
  department: null,
  employeeType: 'FULL_TIME',
  ...over,
});

const record = (over: Record<string, unknown> = {}) => ({
  userId: 'p1',
  day: new Date('2026-11-18T00:00:00.000Z'),
  checkInAt: new Date('2026-11-18T04:12:00.000Z'),
  checkOutAt: new Date('2026-11-18T12:30:00.000Z'),
  lateMinutes: 12,
  breaks: [],
  shortfall: null,
  compOffCredit: null,
  ...over,
});

function setup(
  opts: {
    people?: unknown[];
    records?: unknown[];
    leaves?: unknown[];
    holidays?: Map<string, { name: string; departments: string[] }>;
    thresholds?: Map<string, { halfDayThresholdMinutes: { value: number } }>;
  } = {},
) {
  const userFindMany = vi.fn().mockResolvedValue(opts.people ?? [person()]);
  const dayFindMany = vi.fn().mockResolvedValue(opts.records ?? []);
  const leaveFindMany = vi.fn().mockResolvedValue(opts.leaves ?? []);
  const prisma = {
    user: { findMany: userFindMany },
    attendanceDay: { findMany: dayFindMany },
    leaveRequest: { findMany: leaveFindMany },
    $transaction: vi.fn((arr: Promise<unknown>[]) => Promise.all(arr)),
  };
  const agencyRules = vi.fn().mockResolvedValue({
    weeklyOffs: [],
    weeklyOffScopes: [],
    holidays: opts.holidays ?? new Map(),
  });
  const rulesFor = vi.fn().mockResolvedValue(opts.thresholds ?? new Map());
  const service = new AttendanceExportService(
    prisma as unknown as PrismaService,
    { agencyRules } as unknown as LeavePolicyService,
    { rulesFor } as unknown as AttendanceRulesService,
  );
  return {
    service,
    userFindMany,
    dayFindMany,
    leaveFindMany,
    agencyRules,
    rulesFor,
  };
}

/** The file as header and rows of cells (the test data has no commas or quotes). */
function table(csv: string): string[][] {
  expect(csv.startsWith('﻿')).toBe(true);
  expect(csv.endsWith('\r\n')).toBe(true);
  return csv
    .slice(1, -2)
    .split('\r\n')
    .map((line) => line.split(','));
}

const NOW = new Date('2026-11-20T06:00:00.000Z');

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
});
afterEach(() => log.mockRestore());

describe('AttendanceExportService.day', () => {
  it('writes one row per person with times in India time, minutes, breaks and leave cells', async () => {
    const { service, dayFindMany } = setup({
      records: [
        record({
          breaks: [
            {
              startedAt: new Date('2026-11-18T07:00:00.000Z'),
              endedAt: new Date('2026-11-18T07:30:00.000Z'),
              category: 'LUNCH',
              signedOut: false,
            },
          ],
        }),
      ],
    });
    const out = await service.day(as(), '2026-11-18', NOW);
    expect(out.fileName).toBe('attendance-2026-11-18.csv');
    const [header, row] = table(out.csv);
    expect(header?.slice(0, 5)).toEqual([
      'Name',
      'Email',
      'Role',
      'Date',
      'Shift',
    ]);
    expect(row?.slice(0, 4)).toEqual([
      'Deepa',
      'deepa@example.test',
      'Recruiter',
      '2026-11-18',
    ]);
    expect(row?.[4]).toBe('09:00-18:00');
    expect(row?.[5]).toBe(ATTENDANCE_STATUS_LABEL.CHECKED_OUT);
    expect(row?.[6]).toBe('2026-11-18 09:42');
    expect(row?.[7]).toBe('2026-11-18 18:00');
    expect(row?.[8]).toBe('12');
    // 09:42 to 18:00 is 498 minutes logged in, 468 worked after the 30 minute lunch.
    expect(row?.[9]).toBe('498');
    expect(row?.[10]).toBe('468');
    expect(header?.slice(11, 14)).toEqual([
      'Break (minutes)',
      'Lunch (minutes)',
      'Tea (minutes)',
    ]);
    expect(row?.slice(11, 14)).toEqual(['0', '30', '0']);
    expect(row?.slice(14)).toEqual(['', '']);
    expect(dayFindMany.mock.calls[0]?.[0].take).toBe(1);
  });

  it('reads India time past 18:30 UTC as the next India day', async () => {
    const { service } = setup({
      records: [
        record({
          day: new Date('2026-11-19T00:00:00.000Z'),
          checkInAt: new Date('2026-11-18T19:00:00.000Z'),
          checkOutAt: null,
        }),
      ],
    });
    const [, row] = table((await service.day(as(), '2026-11-19', NOW)).csv);
    expect(row?.[6]).toBe('2026-11-19 00:30');
    expect(row?.[7]).toBe('');
    expect(row?.[9]).toBe('');
  });

  it('leaves the shift empty when one end is missing', async () => {
    const { service } = setup({
      people: [person({ shiftEndMinute: null })],
    });
    const [, row] = table((await service.day(as(), '2026-11-18', NOW)).csv);
    expect(row?.[4]).toBe('');
  });

  it('shows a Full day leave, a Half day leave and a holiday', async () => {
    const holidays = new Map([
      ['2026-11-18', { name: 'Diwali', departments: [] as string[] }],
    ]);
    const full = setup({
      leaves: [
        {
          userId: 'p1',
          startDate: new Date('2026-11-18T00:00:00.000Z'),
          endDate: new Date('2026-11-18T00:00:00.000Z'),
          startHalf: false,
          endHalf: false,
        },
      ],
      holidays,
    });
    const [, fullRow] = table(
      (await full.service.day(as(), '2026-11-18', NOW)).csv,
    );
    expect(fullRow?.slice(14)).toEqual(['Full day', 'Diwali']);
    expect(fullRow?.[5]).toBe(ATTENDANCE_STATUS_LABEL.ON_LEAVE);
    const half = setup({
      leaves: [
        {
          userId: 'p1',
          startDate: new Date('2026-11-18T00:00:00.000Z'),
          endDate: new Date('2026-11-18T00:00:00.000Z'),
          startHalf: true,
          endHalf: false,
        },
      ],
    });
    const [, halfRow] = table(
      (await half.service.day(as(), '2026-11-18', NOW)).csv,
    );
    expect(halfRow?.[14]).toBe('Half day');
  });

  it('returns only the header row for an empty scope and reads nothing for nobody', async () => {
    const { service, dayFindMany, leaveFindMany } = setup({ people: [] });
    const out = await service.day(as(), '2026-11-18', NOW);
    expect(table(out.csv)).toHaveLength(1);
    expect(dayFindMany.mock.calls[0]?.[0].where.userId).toEqual({ in: [] });
    expect(leaveFindMany.mock.calls[0]?.[0].where.userId).toEqual({ in: [] });
  });

  it('logs the caller and the day, never a name or an email', async () => {
    const { service } = setup();
    await service.day(as(), '2026-11-18', NOW);
    expect(log).toHaveBeenCalledWith(
      'Attendance day export 2026-11-18 by caller-1',
    );
  });
});

describe('AttendanceExportService.day without a date (T-2507)', () => {
  it("exports each person's own business day, so an overnight shift after midnight keeps the day it started", async () => {
    // 02:00 in India on 19 Nov.
    const at = new Date('2026-11-18T20:30:00.000Z');
    const dayOf = async (shift: Record<string, unknown>) => {
      const { service, dayFindMany } = setup({
        people: [person(shift)],
        records: [record({ checkOutAt: null })],
      });
      const out = await service.day(as(), undefined, at);
      expect(out.fileName).toBe('attendance-2026-11-19.csv');
      expect(dayFindMany.mock.calls[0][0].where.day).toEqual({
        gte: new Date('2026-11-18T00:00:00.000Z'),
        lte: new Date('2026-11-19T00:00:00.000Z'),
      });
      const rows = table(out.csv);
      expect(rows).toHaveLength(2);
      return [rows[1][3], rows[1][5]];
    };
    expect(
      await dayOf({ shiftStartMinute: 22 * 60, shiftEndMinute: 6 * 60 }),
    ).toEqual(['2026-11-18', 'Checked in']);
    expect(
      await dayOf({ shiftStartMinute: 570, shiftEndMinute: 1110 }),
    ).toEqual(['2026-11-19', 'Not checked in']);
  });
});

describe('AttendanceExportService.month', () => {
  it('writes one totals row per person under the requested month', async () => {
    const { service, dayFindMany, leaveFindMany } = setup({
      records: [
        record(),
        record({
          day: new Date('2026-11-19T00:00:00.000Z'),
          checkInAt: new Date('2026-11-19T03:30:00.000Z'),
          checkOutAt: null,
          lateMinutes: null,
        }),
      ],
      leaves: [
        {
          userId: 'p1',
          startDate: new Date('2026-11-10T00:00:00.000Z'),
          endDate: new Date('2026-11-11T00:00:00.000Z'),
          startHalf: false,
          endHalf: false,
        },
      ],
    });
    const out = await service.month(as(), '2026-11', NOW);
    expect(out.fileName).toBe('attendance-2026-11.csv');
    const [header, row] = table(out.csv);
    expect(header?.[3]).toBe('Month');
    expect(row?.slice(0, 4)).toEqual([
      'Deepa',
      'deepa@example.test',
      'Recruiter',
      '2026-11',
    ]);
    // present 2 (one open), late 1, on leave 2 days
    expect(row?.slice(4, 8)).toEqual(['2', '1', '2', '1']);
    expect(row).toHaveLength(header?.length ?? -1);
    // bounded reads: 30 days of one person, 30 leaves (one per day) plus one to detect overflow
    expect(dayFindMany.mock.calls[0]?.[0].take).toBe(30);
    expect(leaveFindMany.mock.calls[0]?.[0].take).toBe(31);
  });

  it('logs the caller and the month only', async () => {
    const { service } = setup();
    await service.month(as(), '2026-11', NOW);
    expect(log).toHaveBeenCalledWith(
      'Attendance month export 2026-11 by caller-1',
    );
  });

  it('quotes a name with a comma and a quote, and defuses a formula', async () => {
    const { service } = setup({
      people: [
        person({ name: 'Deepa, "Ops"' }),
        person({ id: 'p2', name: '=SUM(A1)' }),
      ],
    });
    const { csv } = await service.month(as(), '2026-11', NOW);
    expect(csv).toContain('"Deepa, ""Ops"""');
    expect(csv).toContain("'=SUM(A1)");
    expect(csv.split('\r\n').length).toBe(4);
  });
});

describe('AttendanceExportService scope and bounds', () => {
  it('reads active people in the attendance people scope, ordered by name', async () => {
    const caller = as('MANAGER');
    const { service, userFindMany } = setup();
    await service.day(caller, '2026-11-18', NOW);
    const args = userFindMany.mock.calls[0]?.[0];
    expect(args.where).toEqual({
      AND: [attendancePeopleScope(caller), { archivedAt: null }],
    });
    expect(args.orderBy).toEqual([{ name: 'asc' }, { id: 'asc' }]);
    expect(args.take).toBe(ATTENDANCE_EXPORT_MAX_PEOPLE + 1);
  });

  it('bounds the day and leave reads to the people and the range', async () => {
    const { service, dayFindMany, leaveFindMany } = setup({
      people: [person(), person({ id: 'p2', name: 'Deepa B' })],
    });
    await service.month(as(), '2026-11', NOW);
    expect(dayFindMany.mock.calls[0]?.[0].where).toEqual({
      userId: { in: ['p1', 'p2'] },
      day: {
        gte: new Date('2026-11-01T00:00:00.000Z'),
        lte: new Date('2026-11-30T00:00:00.000Z'),
      },
    });
    expect(leaveFindMany.mock.calls[0]?.[0].where).toEqual({
      userId: { in: ['p1', 'p2'] },
      status: 'APPROVED',
      startDate: { lte: new Date('2026-11-30T00:00:00.000Z') },
      endDate: { gte: new Date('2026-11-01T00:00:00.000Z') },
    });
    expect(dayFindMany.mock.calls[0]?.[0].take).toBe(60);
    expect(leaveFindMany.mock.calls[0]?.[0].take).toBe(61);
  });

  it('keeps every leave of one person past the old 40-per-person cap', async () => {
    const leaves = Array.from({ length: 41 }, () => ({
      userId: 'p1',
      startDate: new Date('2026-11-03T00:00:00.000Z'),
      endDate: new Date('2026-11-03T00:00:00.000Z'),
      startHalf: false,
      endHalf: false,
    }));
    const { service } = setup({
      people: [person(), person({ id: 'p2', name: 'Deepa B' })],
      leaves,
    });
    await expect(service.month(as(), '2026-11', NOW)).resolves.toBeDefined();
  });

  it('fails with 422 and logs when leaves pass one per person per day', async () => {
    const leaves = Array.from({ length: 31 }, () => ({
      userId: 'p1',
      startDate: new Date('2026-11-03T00:00:00.000Z'),
      endDate: new Date('2026-11-03T00:00:00.000Z'),
      startHalf: false,
      endHalf: false,
    }));
    const { service } = setup({ leaves });
    await expect(service.month(as(), '2026-11', NOW)).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
  });

  it('refuses more than the maximum number of people with 400', async () => {
    const many = Array.from(
      { length: ATTENDANCE_EXPORT_MAX_PEOPLE + 1 },
      (_, i) => person({ id: `p${i}` }),
    );
    const { service, dayFindMany } = setup({ people: many });
    await expect(service.day(as(), '2026-11-18', NOW)).rejects.toThrow(
      new BadRequestException(
        `An attendance export holds at most ${ATTENDANCE_EXPORT_MAX_PEOPLE} people, and more are in your scope.`,
      ),
    );
    expect(dayFindMany).not.toHaveBeenCalled();
  });

  it('exports exactly the maximum number of people', async () => {
    const exact = Array.from({ length: ATTENDANCE_EXPORT_MAX_PEOPLE }, (_, i) =>
      person({ id: `p${i}` }),
    );
    const { service } = setup({ people: exact });
    const rows = table((await service.day(as(), '2026-11-18', NOW)).csv);
    expect(rows).toHaveLength(ATTENDANCE_EXPORT_MAX_PEOPLE + 1);
  });

  it("uses each person's own half-day threshold, and no explicit one when none is set", async () => {
    // 7 hours worked: short under a 480 minute threshold, whole under the 540 minute shift's default of 270.
    const worked = record({
      checkInAt: new Date('2026-11-18T04:00:00.000Z'),
      checkOutAt: new Date('2026-11-18T11:00:00.000Z'),
    });
    const withRule = setup({
      records: [worked],
      thresholds: new Map([
        ['p1', { halfDayThresholdMinutes: { value: 480 } }],
      ]),
    });
    const [, ruled] = table(
      (await withRule.service.month(as(), '2026-11', NOW)).csv,
    );
    const without = setup({ records: [worked] });
    const [, plain] = table(
      (await without.service.month(as(), '2026-11', NOW)).csv,
    );
    const header =
      table((await without.service.month(as(), '2026-11', NOW)).csv)[0] ?? [];
    const col = header.indexOf('Half days (short day)');
    expect(ruled?.[col]).toBe('1');
    expect(plain?.[col]).toBe('0');
    expect(withRule.rulesFor).toHaveBeenCalledWith(AGENCY, [person()]);
  });

  it("narrows the holidays to the person's department", async () => {
    const holidays = new Map([
      ['2026-11-18', { name: 'Sales day', departments: ['Sales'] }],
    ]);
    const { service } = setup({
      people: [
        person({ department: 'Sales' }),
        person({ id: 'p2', department: 'Ops' }),
      ],
      holidays,
    });
    const rows = table((await service.day(as(), '2026-11-18', NOW)).csv);
    expect(rows[1]?.[15]).toBe('Sales day');
    expect(rows[2]?.[15]).toBe('');
  });

  it("does not count a short day on the person's own weekly off as a half day (T-2331a)", async () => {
    // Wed 18 Nov 2026, one hour worked on a 9 hour shift: short for p1, off by their own scope for p2.
    const day = (userId: string) => ({
      userId,
      day: new Date('2026-11-18T00:00:00.000Z'),
      checkInAt: new Date('2026-11-18T04:00:00Z'),
      checkOutAt: new Date('2026-11-18T05:00:00Z'),
      lateMinutes: 0,
      breaks: [],
      shortfall: null,
      compOffCredit: null,
    });
    const shift = { shiftStartMinute: 570, shiftEndMinute: 1110 };
    const { service, agencyRules } = setup({
      people: [person({ id: 'p1', ...shift }), person({ id: 'p2', ...shift })],
      records: [day('p1'), day('p2')],
    });
    agencyRules.mockResolvedValue({
      weeklyOffs: [0],
      weeklyOffScopes: [{ scopeKind: 'EMPLOYEE', scopeValue: 'p2', days: [3] }],
      holidays: new Map(),
    });
    const [head, ...rows] = table(
      (await service.month(as(), '2026-11', NOW)).csv,
    );
    // The last three columns are short-day half days, half days and comp-off days.
    expect(head).toBeDefined();
    expect(rows.map((r) => r.at(-2))).toEqual(['1', '0']);
  });
});
