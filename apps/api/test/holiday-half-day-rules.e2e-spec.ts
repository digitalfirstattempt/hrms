import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { shiftEndAt } from './../src/attendance/attendance-day.js';
import { AttendanceService } from './../src/attendance/attendance.service.js';
import { indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteOwnAgency,
  sessionFor,
  useOwnAgency,
  userIds,
} from './helpers.js';

/** A future Tuesday (no weekly off), for the department holiday and the leave counts. */
const OFFSITE = '2026-12-08';

/**
 * Holiday and half-day rules (T-2190, D-22190): a holiday may be for some departments only; work on a holiday earns one
 * comp-off credit (a full day, or half for a day under the half-day threshold) that the comp-off leave type's balance
 * reads; a checked-out day under the threshold counts as a half day in the month summary. The file has its own agency,
 * so its holidays, rules and leave types reach nobody else.
 */
describe('Holiday and half-day rules (e2e, T-2190)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let agencyId: string;
  let boss: TestUser;
  let manager: TestUser;
  let sales: TestUser;
  let accounts: TestUser;

  const http = () => request(app.getHttpServer());
  const post = async (user: TestUser, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send(body);
  const get = async (user: TestUser, path: string) =>
    http()
      .get(`/api/v1${path}`)
      .set('Cookie', await sessionFor(user));

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    agencyId = await useOwnAgency();
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    sales = await createDeepa('RECRUITER', manager.id, {
      department: 'Sales',
    });
    accounts = await createDeepa('RECRUITER', manager.id, {
      department: 'Accounts',
    });
  });

  afterAll(async () => {
    const mine = { userId: { in: userIds } };
    await prisma.compOffCredit.deleteMany({ where: mine });
    await prisma.attendanceShortfall.deleteMany({
      where: { attendanceDay: mine },
    });
    await prisma.attendanceDay.deleteMany({ where: mine });
    await prisma.notification.deleteMany({ where: mine });
    await prisma.leaveStatusChange.deleteMany({
      where: { leaveRequest: mine },
    });
    await prisma.leaveRequest.deleteMany({ where: mine });
    await prisma.leaveType.deleteMany({ where: { agencyId } });
    await prisma.holiday.deleteMany({ where: { agencyId } });
    await prisma.leavePolicyChange.deleteMany({ where: { agencyId } });
    await prisma.attendanceRuleOverride.deleteMany({ where: { agencyId } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await deleteOwnAgency(prisma);
    await app.close();
  });

  it('keeps holiday, rule and leave type edits to the Owner (403)', async () => {
    const holiday = { date: OFFSITE, name: 'Offsite', departments: ['Sales'] };
    expect(
      (await post(manager, '/leave-policy/holidays', holiday)).status,
    ).toBe(403);
    expect(
      (
        await post(manager, '/leave-policy/types', {
          name: 'Comp-off',
          paid: true,
          compOff: true,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await post(manager, '/attendance-rules', {
          scopeKind: 'DEPARTMENT',
          department: 'Sales',
          halfDayThresholdMinutes: 300,
          reason: 'Short days',
        })
      ).status,
    ).toBe(403);
    const bad = await post(boss, '/leave-policy/holidays', {
      ...holiday,
      departments: [' '],
    });
    expect(bad.status).toBe(400);
  });

  it('makes a department-only holiday a holiday only for that department', async () => {
    const created = await post(boss, '/leave-policy/holidays', {
      date: OFFSITE,
      name: 'Sales offsite',
      departments: ['  sales ', 'Sales'],
    });
    expect(created.status).toBe(201);
    expect(created.body.departments).toEqual(['sales']);
    const change = await prisma.leavePolicyChange.findFirst({
      where: { agencyId, subjectId: created.body.id },
      select: { toValue: true, changedById: true },
    });
    expect(change).toMatchObject({
      changedById: boss.id,
      toValue: { date: OFFSITE, departments: ['sales'] },
    });

    const monthOf = async (person: TestUser) =>
      (await get(boss, `/attendance/month?month=2026-12&userId=${person.id}`))
        .body as { days: { day: string; holiday: string | null }[] };
    const salesDay = (await monthOf(sales)).days.find((d) => d.day === OFFSITE);
    const accountsDay = (await monthOf(accounts)).days.find(
      (d) => d.day === OFFSITE,
    );
    expect(salesDay?.holiday).toBe('Sales offsite');
    expect(accountsDay?.holiday).toBeNull();

    // Leave counts skip the day only for the department.
    const type = await post(boss, '/leave-policy/types', {
      name: 'Casual',
      paid: true,
    });
    expect(type.status).toBe(201);
    const ask = (person: TestUser) =>
      post(person, '/leaves', {
        leaveTypeId: type.body.id,
        startDate: OFFSITE,
        endDate: OFFSITE,
        reason: 'Family',
      });
    const salesAsk = await ask(sales);
    expect(salesAsk.status).toBe(400);
    const accountsAsk = await ask(accounts);
    expect(accountsAsk.status).toBe(201);
    expect(accountsAsk.body.days).toBe(1);
  });

  it('credits comp-off once for work on a holiday, half for a day under the threshold', async () => {
    const today = indiaDay(new Date());
    expect(
      (
        await post(boss, '/leave-policy/holidays', {
          date: today,
          name: 'Sales day',
          departments: ['Sales'],
        })
      ).status,
    ).toBe(201);
    const compOff = await post(boss, '/leave-policy/types', {
      name: 'Comp-off',
      paid: true,
      compOff: true,
    });
    expect(compOff.status).toBe(201);
    expect(compOff.body.compOff).toBe(true);
    const second = await post(boss, '/leave-policy/types', {
      name: 'Comp-off again',
      paid: true,
      compOff: true,
    });
    expect(second.status).toBe(409);
    const rule = await post(boss, '/attendance-rules', {
      scopeKind: 'DEPARTMENT',
      department: 'Sales',
      halfDayThresholdMinutes: 360,
      reason: 'Six hours make a day',
    });
    expect(rule.status).toBe(201);
    const effective = await get(
      boss,
      `/attendance-rules/effective?userId=${sales.id}`,
    );
    expect(effective.body.halfDayThresholdMinutes).toEqual({
      value: 360,
      scopeKind: 'DEPARTMENT',
    });

    // Five hours worked on the holiday, under the six-hour threshold: half a day of comp-off.
    const now = Date.now();
    // Signing in checks the person in (D-156), so today's row may exist: move it back five hours.
    await prisma.attendanceDay.upsert({
      where: { userId_day: { userId: sales.id, day: toDbDate(today) } },
      create: {
        userId: sales.id,
        day: toDbDate(today),
        checkInAt: new Date(now - 5 * 3_600_000),
        lateMinutes: 0,
      },
      update: { checkInAt: new Date(now - 5 * 3_600_000), checkOutAt: null },
    });
    const out = await post(sales, '/attendance/check-out');
    expect(out.status).toBe(200);
    expect((await post(sales, '/attendance/check-out')).status).toBe(409);
    await app.get(AttendanceService).sweepShortfalls();
    const credits = await prisma.compOffCredit.findMany({
      where: { userId: sales.id },
      select: { halfDays: true, holidayName: true, agencyId: true },
    });
    expect(credits).toEqual([
      { halfDays: 1, holidayName: 'Sales day', agencyId },
    ]);

    const balances = await get(sales, '/leaves/balances');
    const row = (
      balances.body.items as {
        leaveType: { id: string };
        allowanceDays: number | null;
        remainingDays: number | null;
      }[]
    ).find((b) => b.leaveType.id === compOff.body.id);
    expect(row).toMatchObject({ allowanceDays: 0.5, remainingDays: 0.5 });
    const month = await get(
      boss,
      `/attendance/month?month=${today.slice(0, 7)}&userId=${sales.id}`,
    );
    expect(month.body.summary.compOffDays).toBe(0.5);

    // Accounts has no holiday today: the same work earns nothing.
    const worked = {
      checkInAt: new Date(now - 8 * 3_600_000),
      checkOutAt: new Date(now),
    };
    await prisma.attendanceDay.upsert({
      where: { userId_day: { userId: accounts.id, day: toDbDate(today) } },
      create: {
        userId: accounts.id,
        day: toDbDate(today),
        lateMinutes: 0,
        ...worked,
      },
      update: worked,
    });
    await app.get(AttendanceService).sweepShortfalls();
    expect(
      await prisma.compOffCredit.count({ where: { userId: accounts.id } }),
    ).toBe(0);
  });

  it('credits an open holiday day at its check-out, never from a sweep tick at the shift end', async () => {
    // Sales has today's "Sales day" holiday and the six-hour threshold from the test above.
    const late = await createDeepa('RECRUITER', manager.id, {
      department: 'Sales',
    });
    const today = indiaDay(new Date());
    const shift = { shiftStartMinute: 0, shiftEndMinute: 60 };
    const end = shiftEndAt(today, shift);
    // Checked in two hours before the shift end and still working when the sweep ticks after it.
    await prisma.attendanceDay.upsert({
      where: { userId_day: { userId: late.id, day: toDbDate(today) } },
      create: {
        userId: late.id,
        day: toDbDate(today),
        checkInAt: new Date(end.getTime() - 2 * 3_600_000),
        lateMinutes: 0,
      },
      update: {
        checkInAt: new Date(end.getTime() - 2 * 3_600_000),
        checkOutAt: null,
      },
    });
    await prisma.user.update({ where: { id: late.id }, data: shift });
    await app
      .get(AttendanceService)
      .sweepShortfalls(new Date(Math.max(Date.now(), end.getTime() + 60_000)));
    expect(
      await prisma.compOffCredit.count({ where: { userId: late.id } }),
    ).toBe(0);

    // A full day by the time they check out: the credit reads it.
    await prisma.user.update({
      where: { id: late.id },
      data: { shiftStartMinute: null, shiftEndMinute: null },
    });
    await prisma.attendanceDay.update({
      where: { userId_day: { userId: late.id, day: toDbDate(today) } },
      data: { checkInAt: new Date(Date.now() - 7 * 3_600_000) },
    });
    expect((await post(late, '/attendance/check-out')).status).toBe(200);
    const credits = await prisma.compOffCredit.findMany({
      where: { userId: late.id },
      select: { halfDays: true },
    });
    expect(credits).toEqual([{ halfDays: 2 }]);
  });

  it('counts a checked-out day under the threshold as a half day (half the shift by default)', async () => {
    // Accounts works 09:00 to 18:00, so with the agency's 0 the threshold is 270 minutes. Set here, so the sign-ins
    // above are never outside a shift; the Owner reads the month.
    await prisma.user.update({
      where: { id: accounts.id },
      data: { shiftStartMinute: 9 * 60, shiftEndMinute: 18 * 60 },
    });
    const day = (d: string, minutes: number) => ({
      userId: accounts.id,
      day: toDbDate(d),
      checkInAt: new Date(`${d}T04:00:00.000Z`),
      checkOutAt: new Date(
        new Date(`${d}T04:00:00.000Z`).getTime() + minutes * 60_000,
      ),
      lateMinutes: 0,
    });
    await prisma.attendanceDay.createMany({
      data: [day('2026-10-05', 180), day('2026-10-06', 480)],
    });
    const month = await get(
      boss,
      `/attendance/month?month=2026-10&userId=${accounts.id}`,
    );
    expect(month.status).toBe(200);
    const byDay = new Map(
      (
        month.body.days as {
          day: string;
          shortDayHalfDay: boolean;
          halfDay: boolean;
        }[]
      ).map((d) => [d.day, d]),
    );
    expect(byDay.get('2026-10-05')).toMatchObject({
      shortDayHalfDay: true,
      halfDay: true,
    });
    expect(byDay.get('2026-10-06')).toMatchObject({ halfDay: false });
    expect(month.body.summary).toMatchObject({
      daysPresent: 2,
      shortDayHalfDays: 1,
      halfDays: 1,
    });
  });
});
