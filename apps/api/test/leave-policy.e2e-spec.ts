import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import { toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  leaveFields,
  sessionFor,
  userIds,
} from './helpers.js';

// T-419 (D-078): the Owner defines leave types, holidays and weekly offs; a leave request counts
// days without them and is checked against the yearly balance. Holidays and weekly offs are
// agency-wide, so this spec uses dates in 2040 and restores the weekly offs it changes.
const TAG = randomUUID().slice(0, 8);
const HOLIDAY = '2040-03-07'; // Wednesday
const WEEKLY_OFFS = [0, 6];

describe('Leave policy (e2e, T-419)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  let recruiter: TestUser;
  let originalOffs: { weeklyOffDays: number[]; updatedById: string } | null;

  const http = () => request(app.getHttpServer());
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const send = (
    method: 'post' | 'put' | 'patch' | 'delete',
    cookie: string,
    path: string,
    body?: object,
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  let ownerCookie: string;
  let recruiterCookie: string;

  const makeType = async (
    name: string,
    paid: boolean,
    yearlyAllowanceDays?: number,
  ) => {
    const res = await send('post', ownerCookie, '/leave-policy/types', {
      name: `${name} ${TAG}`,
      paid,
      yearlyAllowanceDays,
    }).expect(201);
    return res.body as { id: string; name: string };
  };
  const ask = (leaveTypeId: string, startDate: string, endDate: string) =>
    send('post', recruiterCookie, '/leaves', {
      leaveTypeId,
      startDate,
      endDate,
      reason: 'Family function',
    });
  const changes = (subject: 'LEAVE_TYPE' | 'HOLIDAY' | 'WEEKLY_OFF') =>
    prisma.leavePolicyChange.findMany({
      where: { subject, changedById: boss.id },
      orderBy: { createdAt: 'asc' },
    });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    recruiter = await createDeepa('RECRUITER', tl.id);
    ownerCookie = await sessionFor(boss);
    recruiterCookie = await sessionFor(recruiter);
    await prisma.holiday.deleteMany({
      where: {
        date: { gte: toDbDate('2040-01-01'), lte: toDbDate('2041-12-31') },
      },
    });
    originalOffs = await prisma.leavePolicy.findFirst({
      select: { weeklyOffDays: true, updatedById: true },
    });
    await send('put', ownerCookie, '/leave-policy/weekly-offs', {
      days: WEEKLY_OFFS,
    }).expect(200);
    await send('post', ownerCookie, '/leave-policy/holidays', {
      date: HOLIDAY,
      name: `Deepa day ${TAG}`,
    }).expect(201);
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.leaveStatusChange.deleteMany({
      where: { leaveRequest: { userId: { in: userIds } } },
    });
    await prisma.leaveRequest.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.leaveType.deleteMany({
      where: { name: { endsWith: TAG } },
    });
    await prisma.holiday.deleteMany({
      where: {
        date: { gte: toDbDate('2040-01-01'), lte: toDbDate('2041-12-31') },
      },
    });
    await prisma.leavePolicyChange.deleteMany({
      where: { changedById: { in: userIds } },
    });
    if (originalOffs) {
      await prisma.leavePolicy.updateMany({
        where: { singleton: true },
        data: originalOffs,
      });
    } else {
      await prisma.leavePolicy.deleteMany({
        where: { updatedById: { in: userIds } },
      });
    }
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('Owner only', () => {
    const NOT_OWNER: Role[] = ['MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'];

    it.each(NOT_OWNER)('%s gets 403 on every config route', async (role) => {
      const user = await createDeepa(role, boss.id);
      const cookie = await sessionFor(user);
      const id = randomUUID();
      await get(cookie, '/leave-policy/types').expect(403);
      await send('post', cookie, '/leave-policy/types', {
        name: `X ${TAG}`,
        paid: true,
      }).expect(403);
      await send('patch', cookie, `/leave-policy/types/${id}`, {
        active: false,
      }).expect(403);
      await get(cookie, '/leave-policy/holidays').expect(403);
      await send('post', cookie, '/leave-policy/holidays', {
        date: '2040-05-01',
        name: 'X',
      }).expect(403);
      await send('delete', cookie, `/leave-policy/holidays/${id}`).expect(403);
      await get(cookie, '/leave-policy/weekly-offs').expect(403);
      await send('put', cookie, '/leave-policy/weekly-offs', {
        days: [0],
      }).expect(403);
    });
  });

  describe('leave types', () => {
    it('creates, edits and retires a type, auditing each change', async () => {
      const type = await makeType('Casual', true, 10);
      const edited = await send(
        'patch',
        ownerCookie,
        `/leave-policy/types/${type.id}`,
        { yearlyAllowanceDays: 12 },
      ).expect(200);
      expect(edited.body).toMatchObject({
        paid: true,
        yearlyAllowanceDays: 12,
        active: true,
      });
      // The same edit again changes nothing and writes no audit row.
      await send('patch', ownerCookie, `/leave-policy/types/${type.id}`, {
        yearlyAllowanceDays: 12,
      }).expect(200);
      await send('patch', ownerCookie, `/leave-policy/types/${type.id}`, {
        active: false,
      }).expect(200);

      const rows = (await changes('LEAVE_TYPE')).filter(
        (c) => c.subjectId === type.id,
      );
      expect(rows).toHaveLength(3);
      expect(rows[0]).toMatchObject({ fromValue: null });
      expect(rows[1]).toMatchObject({
        fromValue: { yearlyAllowanceDays: 10 },
        toValue: { yearlyAllowanceDays: 12 },
        changedById: boss.id,
      });
      expect(rows[2]).toMatchObject({
        fromValue: { active: true },
        toValue: { active: false },
      });
    });

    it('refuses a name taken ignoring case (409) and an allowance on unpaid leave (400)', async () => {
      const type = await makeType('Sick', true);
      const dup = await send('post', ownerCookie, '/leave-policy/types', {
        name: type.name.toUpperCase(),
        paid: true,
      }).expect(409);
      expect(dup.body.message).toBe(
        'A leave type with this name already exists. Choose another name.',
      );
      const unpaid = await send('post', ownerCookie, '/leave-policy/types', {
        name: `Loss of pay ${TAG}`,
        paid: false,
        yearlyAllowanceDays: 5,
      }).expect(400);
      expect(unpaid.body.message).toBe(
        'Unpaid leave has no yearly allowance. Leave the allowance empty.',
      );
      await send('post', ownerCookie, '/leave-policy/types', {
        name: '  ',
        paid: true,
      }).expect(400);
      await send('post', ownerCookie, '/leave-policy/types', {
        name: `Big ${TAG}`,
        paid: true,
        yearlyAllowanceDays: 400,
      }).expect(400);
      await send('patch', ownerCookie, `/leave-policy/types/${randomUUID()}`, {
        active: false,
      }).expect(404);
    });

    it('lists types in a page, filtered by name and by use', async () => {
      const type = await makeType('Listed', true);
      const res = await get(
        ownerCookie,
        `/leave-policy/types?q=Listed%20${TAG}&pageSize=1`,
      ).expect(200);
      expect(res.body).toMatchObject({ total: 1, page: 1, pageSize: 1 });
      expect(res.body.items[0]).toMatchObject({ id: type.id, active: true });
      const retired = await get(
        ownerCookie,
        `/leave-policy/types?q=Listed%20${TAG}&active=false`,
      ).expect(200);
      expect(retired.body.total).toBe(0);
    });

    it('keeps the seeded General type so older requests still read', async () => {
      const { leaveTypeId } = await leaveFields(
        prisma,
        '2040-01-01',
        '2040-01-01',
      );
      const general = await prisma.leaveType.findUnique({
        where: { id: leaveTypeId },
      });
      expect(general).toMatchObject({ name: 'General', paid: true });
    });
  });

  describe('holidays', () => {
    it('adds, rejects a second on a date, lists by year and deletes, auditing each', async () => {
      const added = await send('post', ownerCookie, '/leave-policy/holidays', {
        date: '2041-01-26',
        name: `Republic ${TAG}`,
      }).expect(201);
      expect(added.body).toMatchObject({ date: '2041-01-26' });
      const dup = await send('post', ownerCookie, '/leave-policy/holidays', {
        date: '2041-01-26',
        name: 'Again',
      }).expect(409);
      expect(dup.body.message).toBe(
        `26 Jan 2041 is already a holiday (Republic ${TAG}).`,
      );
      await send('post', ownerCookie, '/leave-policy/holidays', {
        date: '2040-02-30',
        name: 'Never',
      }).expect(400);

      const y2041 = await get(
        ownerCookie,
        `/leave-policy/holidays?year=2041&q=${TAG}`,
      ).expect(200);
      expect(y2041.body.items.map((h: { date: string }) => h.date)).toEqual([
        '2041-01-26',
      ]);
      const both = await get(
        ownerCookie,
        `/leave-policy/holidays?q=${TAG}&pageSize=1&page=2`,
      ).expect(200);
      expect(both.body).toMatchObject({ total: 2, page: 2, pageSize: 1 });
      expect(both.body.items[0].date).toBe('2041-01-26');

      await send(
        'delete',
        ownerCookie,
        `/leave-policy/holidays/${added.body.id}`,
      ).expect(204);
      await send(
        'delete',
        ownerCookie,
        `/leave-policy/holidays/${added.body.id}`,
      ).expect(404);
      const rows = (await changes('HOLIDAY')).filter(
        (c) => c.subjectId === added.body.id,
      );
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({
        fromValue: null,
        toValue: { date: '2041-01-26' },
      });
      expect(rows[1]).toMatchObject({
        toValue: null,
        fromValue: { date: '2041-01-26' },
      });
    });
  });

  describe('weekly offs', () => {
    it('reads what was set, refuses bad sets and logs a change', async () => {
      const now = await get(ownerCookie, '/leave-policy/weekly-offs').expect(
        200,
      );
      expect(now.body).toMatchObject({
        days: WEEKLY_OFFS,
        updatedBy: { id: boss.id },
      });
      for (const days of [[7], [-1], [1, 1], [0, 1, 2, 3, 4, 5, 6]]) {
        await send('put', ownerCookie, '/leave-policy/weekly-offs', {
          days,
        }).expect(400);
      }
      const before = (await changes('WEEKLY_OFF')).length;
      await send('put', ownerCookie, '/leave-policy/weekly-offs', {
        days: [6, 0],
      }).expect(200);
      expect((await changes('WEEKLY_OFF')).length).toBe(before);
      const rows = await changes('WEEKLY_OFF');
      expect(rows[0]).toMatchObject({
        toValue: { days: WEEKLY_OFFS, names: ['Sunday', 'Saturday'] },
        subjectId: null,
      });
    });
  });

  describe('leave requests', () => {
    it('counts days without weekly offs and holidays, and stores them (acceptance)', async () => {
      const type = await makeType('Counted', true);
      // Mon 5 to Sun 11 March 2040: 7 days, minus Sat and Sun, minus Wednesday's holiday.
      const res = await ask(type.id, '2040-03-05', '2040-03-11').expect(201);
      expect(res.body).toMatchObject({
        days: 4,
        leaveType: { id: type.id, name: type.name, paid: true },
      });
      const list = await get(recruiterCookie, '/leaves?pageSize=100').expect(
        200,
      );
      expect(
        list.body.items.find((l: { id: string }) => l.id === res.body.id).days,
      ).toBe(4);
    });

    it('refuses days that are all off, across New Year, and a retired or unknown type (400)', async () => {
      const type = await makeType('Edge', true);
      const off = await ask(type.id, '2040-03-10', '2040-03-11').expect(400);
      expect(off.body.message).toBe(
        '10 Mar 2040 to 11 Mar 2040 are all weekly offs or holidays, so there is no leave to ask for.',
      );
      const holiday = await ask(type.id, HOLIDAY, HOLIDAY).expect(400);
      expect(holiday.body.message).toBe(
        '7 Mar 2040 is a weekly off or a holiday, so there is no leave to ask for.',
      );
      const year = await ask(type.id, '2040-12-31', '2041-01-01').expect(400);
      expect(year.body.message).toBe(
        'Leave can not run across New Year. Ask for each year as its own request.',
      );
      await send('patch', ownerCookie, `/leave-policy/types/${type.id}`, {
        active: false,
      }).expect(200);
      const retired = await ask(type.id, '2040-04-02', '2040-04-02').expect(
        400,
      );
      expect(retired.body.message).toBe('Choose a leave type that is in use.');
      await ask(randomUUID(), '2040-04-02', '2040-04-02').expect(400);
      await send('post', recruiterCookie, '/leaves', {
        startDate: '2040-04-02',
        endDate: '2040-04-02',
        reason: 'No type',
      }).expect(400);
    });

    it('checks the yearly balance of a paid type with an allowance (acceptance)', async () => {
      const type = await makeType('Capped', true, 5);
      const first = await ask(type.id, '2040-04-09', '2040-04-13').expect(201);
      expect(first.body.days).toBe(5);
      // Pending leave does not use the balance yet: approve it.
      await send(
        'post',
        await sessionFor(await managerOf(recruiter)),
        `/leaves/${first.body.id}/approve`,
        {},
      ).expect(200);
      const over = await ask(type.id, '2040-04-16', '2040-04-16').expect(400);
      expect(over.body.message).toBe(
        `You have 0 of 5 days of ${type.name} left for 2040, and this leave needs 1.`,
      );
    });

    it('counts a half day as 0.5 of the balance and marks it on the month view (acceptance)', async () => {
      const type = await makeType('Halves', true, 5);
      // Mon 2 July 2040: a half day, then Tue 3 to Wed 4 July with a half last day.
      const half = await send('post', recruiterCookie, '/leaves', {
        leaveTypeId: type.id,
        startDate: '2040-07-02',
        endDate: '2040-07-02',
        startHalf: true,
        reason: 'Dentist',
      }).expect(201);
      // A single half day is stored on the first day only.
      expect(half.body).toMatchObject({
        days: 0.5,
        startHalf: true,
        endHalf: false,
      });
      const range = await send('post', recruiterCookie, '/leaves', {
        leaveTypeId: type.id,
        startDate: '2040-07-03',
        endDate: '2040-07-04',
        endHalf: true,
        reason: 'Family function',
      }).expect(201);
      expect(range.body).toMatchObject({
        days: 1.5,
        startHalf: false,
        endHalf: true,
      });
      const cookie = await sessionFor(await managerOf(recruiter));
      for (const leave of [half, range]) {
        await send(
          'post',
          cookie,
          `/leaves/${leave.body.id}/approve`,
          {},
        ).expect(200);
      }
      const month = await get(
        recruiterCookie,
        '/attendance/month?month=2040-07',
      ).expect(200);
      const byDay = new Map(
        (
          month.body.days as {
            day: string;
            leaveHalf: boolean;
            onLeave: boolean;
          }[]
        ).map((d) => [d.day, d]),
      );
      expect(byDay.get('2040-07-02')).toMatchObject({
        onLeave: true,
        leaveHalf: true,
      });
      expect(byDay.get('2040-07-03')).toMatchObject({
        onLeave: true,
        leaveHalf: false,
      });
      expect(byDay.get('2040-07-04')).toMatchObject({
        onLeave: true,
        leaveHalf: true,
      });
      expect(month.body.summary.daysOnLeave).toBe(2);
      // Half-day leave is not "on leave" for the status (the person is expected the other half),
      // on the month view and on the team board; the half is flagged.
      expect(byDay.get('2040-07-02')).toMatchObject({
        status: 'NOT_CHECKED_IN',
      });
      expect(byDay.get('2040-07-03')).toMatchObject({ status: 'ON_LEAVE' });
      const board = async (date: string) => {
        const res = await get(
          cookie,
          `/attendance/team?date=${date}&pageSize=100`,
        ).expect(200);
        return res.body.items.find(
          (r: { person: { id: string } }) => r.person.id === recruiter.id,
        );
      };
      expect(await board('2040-07-02')).toMatchObject({
        status: 'NOT_CHECKED_IN',
        leaveHalf: true,
      });
      expect(await board('2040-07-03')).toMatchObject({
        status: 'ON_LEAVE',
        leaveHalf: false,
      });
      // The last day cannot be the only half of a single day: say so (400).
      const single = await send('post', recruiterCookie, '/leaves', {
        leaveTypeId: type.id,
        startDate: '2040-07-30',
        endDate: '2040-07-30',
        endHalf: true,
        reason: 'Dentist',
      }).expect(400);
      expect(single.body.message).toBe(
        'For one day, ask for a half day with "Half day only". The last day can be a half day only on leave of two or more days.',
      );
      // Half ends still count against the balance: 4 days with both ends half is 3, which fits;
      // 4 whole days do not.
      await send('post', recruiterCookie, '/leaves', {
        leaveTypeId: type.id,
        startDate: '2040-07-16',
        endDate: '2040-07-19',
        startHalf: true,
        endHalf: true,
        reason: 'Trip',
      }).expect(201);
      const over = await ask(type.id, '2040-07-23', '2040-07-26').expect(400);
      expect(over.body.message).toBe(
        `You have 3 of 5 days of ${type.name} left for 2040, and this leave needs 4.`,
      );
    });

    it('has no cap on an unpaid type', async () => {
      const type = await makeType('Unpaid', false);
      const res = await ask(type.id, '2040-05-01', '2040-05-31').expect(201);
      expect(res.body.days).toBeGreaterThan(5);
      expect(res.body.leaveType.paid).toBe(false);
    });

    it('refuses an approval that would pass the allowance (409)', async () => {
      const type = await makeType('Shared', true, 3);
      const a = await ask(type.id, '2040-06-04', '2040-06-05').expect(201);
      const b = await ask(type.id, '2040-06-06', '2040-06-07').expect(201);
      const cookie = await sessionFor(await managerOf(recruiter));
      await send('post', cookie, `/leaves/${a.body.id}/approve`, {}).expect(
        200,
      );
      const res = await send(
        'post',
        cookie,
        `/leaves/${b.body.id}/approve`,
        {},
      ).expect(409);
      expect(res.body.message).toBe(
        `You have 1 of 3 days of ${type.name} left for 2040, and this leave needs 2.`,
      );
      const still = await get(
        recruiterCookie,
        '/leaves?status=PENDING&pageSize=100',
      ).expect(200);
      expect(
        still.body.items.some((l: { id: string }) => l.id === b.body.id),
      ).toBe(true);
    });

    it("lists the caller's balances for this year, in use only", async () => {
      const type = await makeType('Balance', true, 10);
      const gone = await makeType('Retired', true, 10);
      await send('patch', ownerCookie, `/leave-policy/types/${gone.id}`, {
        active: false,
      }).expect(200);
      const year = new Date().getUTCFullYear();
      await prisma.leaveRequest.create({
        data: {
          userId: recruiter.id,
          leaveTypeId: type.id,
          startDate: toDbDate(`${year}-02-02`),
          endDate: toDbDate(`${year}-02-04`),
          halfDays: 7,
          endHalf: true,
          reason: 'Deepa leave',
          status: 'APPROVED',
        },
      });
      const res = await get(
        recruiterCookie,
        '/leaves/balances?pageSize=100',
      ).expect(200);
      const mine = res.body.items.find(
        (b: { leaveType: { id: string } }) => b.leaveType.id === type.id,
      );
      expect(mine).toMatchObject({
        year,
        allowanceDays: 10,
        usedDays: 3.5,
        remainingDays: 6.5,
      });
      expect(
        res.body.items.some(
          (b: { leaveType: { id: string } }) => b.leaveType.id === gone.id,
        ),
      ).toBe(false);
    });
  });

  describe('attendance month', () => {
    it('marks the holiday and the weekly offs without changing any total', async () => {
      const res = await get(
        recruiterCookie,
        '/attendance/month?month=2040-03',
      ).expect(200);
      const day = (d: string) =>
        res.body.days.find((x: { day: string }) => x.day === d);
      expect(day(HOLIDAY)).toMatchObject({
        holiday: `Deepa day ${TAG}`,
        weeklyOff: false,
      });
      expect(day('2040-03-10')).toMatchObject({
        holiday: null,
        weeklyOff: true,
      });
      expect(day('2040-03-12')).toMatchObject({
        holiday: null,
        weeklyOff: false,
      });
      expect(day('2040-03-10').status).toBe('NOT_CHECKED_IN');
    });
  });

  /** The person's direct manager, who approves their leave. */
  async function managerOf(user: TestUser): Promise<TestUser> {
    const tl = await prisma.user.findUniqueOrThrow({
      where: { id: user.reportsToId ?? '' },
    });
    return {
      id: tl.id,
      name: tl.name,
      email: tl.email,
      role: tl.role,
      agencyId: tl.agencyId,
      reportsToId: tl.reportsToId,
      platformAdmin: tl.platformAdmin,
    };
  }
});
