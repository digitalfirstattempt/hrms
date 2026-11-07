import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES, type EmployeeType, type Role } from '@fa/shared';
import request from 'supertest';
import { indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  PASSWORD,
  sessionFor,
  userIds,
} from './helpers.js';

// T-762 (D-087): carry-forward and first-year pro-rating of a yearly allowance, a leave type per
// employee type, and the Owner's change log. Leave requests are in 2042 (Mon 2 June 2042 starts a
// Monday-to-Friday week), where no other spec has holidays, and only on weekdays, so the weekly offs
// another spec sets (Sunday, or Saturday and Sunday) never change a count.
const TAG = randomUUID().slice(0, 8);
const WEEK_ONE = ['2042-06-02', '2042-06-06']; // Mon to Fri: 5 days
const WEEK_TWO = ['2042-06-09', '2042-06-10']; // Mon and Tue: 2 days

describe('Leave policy extras (e2e, T-762)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  let manager: TestUser;
  let ownerCookie: string;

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

  const makeType = async (name: string, body: object) => {
    const res = await send('post', ownerCookie, '/leave-policy/types', {
      name: `${name} ${TAG}`,
      paid: true,
      ...body,
    }).expect(201);
    return res.body as { id: string; name: string };
  };
  const person = async (
    employeeType: EmployeeType,
    joiningDate: string | null,
  ) => {
    const user = await createDeepa('RECRUITER', manager.id, {
      employeeType,
      joiningDate: joiningDate ? toDbDate(joiningDate) : null,
    });
    return { user, cookie: await sessionFor(user) };
  };
  const ask = (cookie: string, leaveTypeId: string, [start, end]: string[]) =>
    send('post', cookie, '/leaves', {
      leaveTypeId,
      startDate: start,
      endDate: end,
      reason: 'Family function',
    });
  const approve = async (id: string) =>
    send('post', ownerCookie, `/leaves/${id}/approve`, {}).expect(200);
  const leftOver = (res: {
    body: { items: { leaveType: { id: string } }[] };
  }) => res.body.items.map((b) => b.leaveType.id);

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    ownerCookie = await sessionFor(boss);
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
    await prisma.leaveType.deleteMany({ where: { name: { endsWith: TAG } } });
    await prisma.leavePolicyChange.deleteMany({
      where: { changedById: { in: userIds } },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('leave type extras', () => {
    it('stores carry-forward, pro-rating and employee types and returns them', async () => {
      const type = await makeType('Extras', {
        yearlyAllowanceDays: 12,
        carryForwardDays: 5,
        prorateFirstYear: true,
        appliesToEmployeeTypes: ['INTERN', 'FULL_TIME'],
      });
      const res = await get(
        ownerCookie,
        '/leave-policy/types?pageSize=100',
      ).expect(200);
      expect(
        res.body.items.find((t: { id: string }) => t.id === type.id),
      ).toMatchObject({
        yearlyAllowanceDays: 12,
        carryForwardDays: 5,
        prorateFirstYear: true,
        appliesToEmployeeTypes: ['FULL_TIME', 'INTERN'],
      });
    });

    it('keeps the old defaults for a type made without them', async () => {
      const type = await makeType('Plain', { yearlyAllowanceDays: 4 });
      const res = await get(
        ownerCookie,
        '/leave-policy/types?pageSize=100',
      ).expect(200);
      expect(
        res.body.items.find((t: { id: string }) => t.id === type.id),
      ).toMatchObject({
        carryForwardDays: 0,
        prorateFirstYear: false,
        appliesToEmployeeTypes: [],
      });
    });

    it('refuses carry-forward or pro-rating without an allowance, and a carry over the allowance (400)', async () => {
      const bad = (body: object) =>
        send('post', ownerCookie, '/leave-policy/types', {
          name: `Bad ${TAG}`,
          paid: true,
          ...body,
        });
      await bad({ carryForwardDays: 2 }).expect(400);
      await bad({ prorateFirstYear: true }).expect(400);
      await bad({ yearlyAllowanceDays: 3, carryForwardDays: 4 }).expect(400);
      await bad({
        yearlyAllowanceDays: 3,
        appliesToEmployeeTypes: ['BOSS'],
      }).expect(400);
      await bad({ yearlyAllowanceDays: 3, carryForwardDays: -1 }).expect(400);
      // an edit that leaves the type without an allowance takes the extras with it
      const type = await makeType('Drop', {
        yearlyAllowanceDays: 3,
        carryForwardDays: 2,
        prorateFirstYear: true,
      });
      const res = await send(
        'patch',
        ownerCookie,
        `/leave-policy/types/${type.id}`,
        { yearlyAllowanceDays: null },
      ).expect(200);
      expect(res.body).toMatchObject({
        yearlyAllowanceDays: null,
        carryForwardDays: 0,
        prorateFirstYear: false,
      });
      await send('patch', ownerCookie, `/leave-policy/types/${type.id}`, {
        carryForwardDays: 1,
      }).expect(400);
    });
  });

  describe('editing the extras', () => {
    it('clears carry-forward, pro-rating and the employee types with null', async () => {
      const type = await makeType('Clear', {
        yearlyAllowanceDays: 10,
        carryForwardDays: 4,
        prorateFirstYear: true,
        appliesToEmployeeTypes: ['INTERN'],
      });
      const res = await send(
        'patch',
        ownerCookie,
        `/leave-policy/types/${type.id}`,
        {
          carryForwardDays: null,
          prorateFirstYear: null,
          appliesToEmployeeTypes: null,
        },
      ).expect(200);
      expect(res.body).toMatchObject({
        yearlyAllowanceDays: 10,
        carryForwardDays: 0,
        prorateFirstYear: false,
        appliesToEmployeeTypes: [],
      });
      const logged = await prisma.leavePolicyChange.findFirst({
        where: { subjectId: type.id },
        orderBy: { createdAt: 'desc' },
        select: { fromValue: true, toValue: true },
      });
      expect(logged?.fromValue).toMatchObject({ carryForwardDays: 4 });
      expect(logged?.toValue).toMatchObject({ carryForwardDays: 0 });
    });

    it('leaves the extras alone when an edit does not name them', async () => {
      const type = await makeType('Keep', {
        yearlyAllowanceDays: 10,
        carryForwardDays: 4,
        appliesToEmployeeTypes: ['INTERN'],
      });
      const res = await send(
        'patch',
        ownerCookie,
        `/leave-policy/types/${type.id}`,
        { active: false },
      ).expect(200);
      expect(res.body).toMatchObject({
        carryForwardDays: 4,
        appliesToEmployeeTypes: ['INTERN'],
        active: false,
      });
    });

    it('refuses unknown, repeated and non-list employee types on create and edit (400)', async () => {
      const type = await makeType('Types', { yearlyAllowanceDays: 3 });
      for (const appliesToEmployeeTypes of [
        ['BOSS'],
        ['INTERN', 'INTERN'],
        'INTERN',
        [1],
      ]) {
        const create = await send('post', ownerCookie, '/leave-policy/types', {
          name: `Bad types ${TAG}`,
          paid: true,
          appliesToEmployeeTypes,
        }).expect(400);
        expect(create.body.fields.appliesToEmployeeTypes).toBeDefined();
        await send('patch', ownerCookie, `/leave-policy/types/${type.id}`, {
          appliesToEmployeeTypes,
        }).expect(400);
      }
    });

    it('refuses a carry-forward that is negative, fractional or over 366 on an edit (400)', async () => {
      const type = await makeType('Carry bad', { yearlyAllowanceDays: 3 });
      for (const carryForwardDays of [-1, 1.5, 367, '2']) {
        await send('patch', ownerCookie, `/leave-policy/types/${type.id}`, {
          carryForwardDays,
        }).expect(400);
      }
      await send('patch', ownerCookie, `/leave-policy/types/${type.id}`, {
        prorateFirstYear: 'yes',
      }).expect(400);
    });

    it('is refused by the database too: carry-forward or pro-rating on a type with no allowance', async () => {
      await expect(
        prisma.leaveType.create({
          data: {
            agencyId: BOOTSTRAP_AGENCY_ID,
            name: `Raw carry ${TAG}`,
            paid: true,
            carryForwardDays: 2,
          },
        }),
      ).rejects.toThrow();
      await expect(
        prisma.leaveType.create({
          data: {
            agencyId: BOOTSTRAP_AGENCY_ID,
            name: `Raw unpaid ${TAG}`,
            paid: false,
            carryForwardDays: 1,
          },
        }),
      ).rejects.toThrow();
      await expect(
        prisma.leaveType.create({
          data: {
            agencyId: BOOTSTRAP_AGENCY_ID,
            name: `Raw prorate ${TAG}`,
            paid: true,
            prorateFirstYear: true,
          },
        }),
      ).rejects.toThrow();
      await expect(
        prisma.leaveType.create({
          data: {
            agencyId: BOOTSTRAP_AGENCY_ID,
            name: `Raw over ${TAG}`,
            paid: true,
            yearlyAllowanceDays: 3,
            carryForwardDays: 4,
          },
        }),
      ).rejects.toThrow();
      // the same rules with an allowance are fine
      await prisma.leaveType.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: `Raw ok ${TAG}`,
          paid: true,
          yearlyAllowanceDays: 3,
          carryForwardDays: 3,
          prorateFirstYear: true,
        },
      });
    });
  });

  describe('a leave type per employee type', () => {
    it('hides a type from other employee types and refuses the request (400)', async () => {
      const type = await makeType('Study', {
        appliesToEmployeeTypes: ['INTERN'],
      });
      const staff = await person('FULL_TIME', null);
      const intern = await person('INTERN', null);

      const staffBalances = await get(
        staff.cookie,
        '/leaves/balances?pageSize=100',
      ).expect(200);
      expect(leftOver(staffBalances)).not.toContain(type.id);
      const refused = await ask(staff.cookie, type.id, WEEK_ONE).expect(400);
      expect(refused.body.message).toBe(
        `${type.name} is only for Intern staff. Choose another leave type.`,
      );

      const internBalances = await get(
        intern.cookie,
        '/leaves/balances?pageSize=100',
      ).expect(200);
      expect(leftOver(internBalances)).toContain(type.id);
      await ask(intern.cookie, type.id, WEEK_ONE).expect(201);
    });

    it('lets every employee type use a type with no list', async () => {
      const type = await makeType('Everyone', {});
      const intern = await person('INTERN', null);
      const res = await get(
        intern.cookie,
        '/leaves/balances?pageSize=100',
      ).expect(200);
      expect(leftOver(res)).toContain(type.id);
    });
  });

  describe('carry-forward and pro-rating', () => {
    const lastYearLeave = async (
      userId: string,
      leaveTypeId: string,
      year: number,
      halfDays: number,
    ) =>
      prisma.leaveRequest.create({
        data: {
          userId,
          leaveTypeId,
          startDate: toDbDate(`${year}-06-03`),
          endDate: toDbDate(`${year}-06-03`),
          halfDays,
          reason: 'Deepa leave',
          status: 'APPROVED',
        },
      });

    it("adds last year's unused days up to the limit to this year's balance", async () => {
      const type = await makeType('Carry', {
        yearlyAllowanceDays: 5,
        carryForwardDays: 3,
      });
      const { user, cookie } = await person('FULL_TIME', '2020-01-01');
      const year = Number(indiaDay(new Date()).slice(0, 4));
      // 1 of 5 days used last year: 4 unused, only 3 carry
      await lastYearLeave(user.id, type.id, year - 1, 2);
      const res = await get(cookie, '/leaves/balances?pageSize=100').expect(
        200,
      );
      expect(
        res.body.items.find(
          (b: { leaveType: { id: string } }) => b.leaveType.id === type.id,
        ),
      ).toMatchObject({
        year,
        allowanceDays: 8,
        carriedDays: 3,
        usedDays: 0,
        remainingDays: 8,
      });
    });

    it('lets carried days cover a request, and refuses past them (400)', async () => {
      const type = await makeType('Carry two', {
        yearlyAllowanceDays: 5,
        carryForwardDays: 3,
      });
      const { user, cookie } = await person('FULL_TIME', '2020-01-01');
      await lastYearLeave(user.id, type.id, 2041, 2);
      const first = await ask(cookie, type.id, WEEK_ONE).expect(201);
      await approve(first.body.id);
      // 5 used of 5 + 3 carried: 2 more fit, 7 of 8 days
      await ask(cookie, type.id, WEEK_TWO).expect(201);
      const over = await ask(cookie, type.id, [
        '2042-06-11',
        '2042-06-12',
      ]).expect(201);
      // approving the second pair would take it to 9 of 8
      const second = await get(
        cookie,
        '/leaves?status=PENDING&pageSize=100',
      ).expect(200);
      const secondId = second.body.items.find(
        (l: { startDate: string }) => l.startDate === WEEK_TWO[0],
      ).id;
      await approve(secondId);
      const refused = await send(
        'post',
        ownerCookie,
        `/leaves/${over.body.id}/approve`,
        {},
      ).expect(409);
      expect(refused.body.message).toBe(
        `You have 1 of 8 days of ${type.name} left for 2042, and this leave needs 2.`,
      );
    });

    it('without carry-forward the same request is refused at the plain allowance', async () => {
      const type = await makeType('No carry', { yearlyAllowanceDays: 5 });
      const { user, cookie } = await person('FULL_TIME', '2020-01-01');
      await lastYearLeave(user.id, type.id, 2041, 2);
      const first = await ask(cookie, type.id, WEEK_ONE).expect(201);
      await approve(first.body.id);
      const refused = await ask(cookie, type.id, WEEK_TWO).expect(400);
      expect(refused.body.message).toBe(
        `You have 0 of 5 days of ${type.name} left for 2042, and this leave needs 2.`,
      );
    });

    it('pro-rates the first year by the months left and carries nothing into it', async () => {
      const type = await makeType('Prorate', {
        yearlyAllowanceDays: 12,
        carryForwardDays: 5,
        prorateFirstYear: true,
      });
      // joined 10 Jul 2042: July to December is 6 months, so 6 of 12 days
      const { cookie } = await person('FULL_TIME', '2042-07-10');
      const first = await ask(cookie, type.id, WEEK_ONE).expect(201);
      await approve(first.body.id);
      const refused = await ask(cookie, type.id, WEEK_TWO).expect(400);
      expect(refused.body.message).toBe(
        `You have 1 of 6 days of ${type.name} left for 2042, and this leave needs 2.`,
      );
    });
  });

  describe('change log', () => {
    it('shows who changed a type or a holiday, and the weekly offs, newest first (acceptance)', async () => {
      const type = await makeType('Logged', { yearlyAllowanceDays: 10 });
      await send('patch', ownerCookie, `/leave-policy/types/${type.id}`, {
        yearlyAllowanceDays: 12,
        carryForwardDays: 4,
      }).expect(200);
      const holiday = await send(
        'post',
        ownerCookie,
        '/leave-policy/holidays',
        {
          date: '2043-08-14',
          name: `Deepa day ${TAG}`,
        },
      ).expect(201);
      await send(
        'delete',
        ownerCookie,
        `/leave-policy/holidays/${holiday.body.id}`,
      ).expect(204);
      await prisma.leavePolicyChange.create({
        data: {
          subject: 'WEEKLY_OFF',
          label: 'Weekly offs',
          fromValue: { days: [0], names: ['Sunday'] },
          toValue: { days: [0, 6], names: ['Sunday', 'Saturday'] },
          agencyId: boss.agencyId,
          changedById: boss.id,
        },
      });

      const res = await get(
        ownerCookie,
        '/leave-policy/changes?pageSize=100',
      ).expect(200);
      expect(res.body).toMatchObject({ page: 1, pageSize: 100 });
      // the five newest by this Owner: the earlier tests in this file made types too
      const mine = res.body.items
        .filter(
          (c: { changedBy: { id: string } }) => c.changedBy.id === boss.id,
        )
        .slice(0, 5);
      const summary = mine.map(
        (c: { subject: string; action: string; label: string }) =>
          `${c.subject} ${c.action} ${c.label}`,
      );
      expect(summary).toEqual([
        'WEEKLY_OFF UPDATED Weekly offs',
        `HOLIDAY DELETED 14 Aug 2043: Deepa day ${TAG}`,
        `HOLIDAY CREATED 14 Aug 2043: Deepa day ${TAG}`,
        `LEAVE_TYPE UPDATED ${type.name}`,
        `LEAVE_TYPE CREATED ${type.name}`,
      ]);
      expect(mine[0].details).toEqual(['Now Sunday, Saturday (was Sunday)']);
      expect(mine[3]).toMatchObject({
        changedBy: { id: boss.id, name: boss.name },
        details: [
          'Yearly allowance changed from 10 days to 12 days',
          'Carry-forward changed from none to up to 4 days',
        ],
      });
      expect(mine[4].details).toEqual(['Paid', '10 days a year']);
      expect(Date.parse(mine[3].createdAt)).toBeGreaterThan(
        Date.parse(mine[4].createdAt) - 1,
      );
    });

    it('keeps one subject when asked and pages the rows', async () => {
      const onlyHolidays = await get(
        ownerCookie,
        '/leave-policy/changes?subject=HOLIDAY&page=1&pageSize=1',
      ).expect(200);
      expect(onlyHolidays.body.items).toHaveLength(1);
      expect(onlyHolidays.body.items[0].subject).toBe('HOLIDAY');
      expect(onlyHolidays.body.total).toBeGreaterThanOrEqual(2);
      await get(ownerCookie, '/leave-policy/changes?subject=NOPE').expect(400);
    });

    it.each<Role>(['MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
      '%s gets 403',
      async (role) => {
        const user = await createDeepa(role, boss.id);
        await get(await sessionFor(user), '/leave-policy/changes').expect(403);
      },
    );
  });

  describe('the change log search and the Indian year', () => {
    it('finds changes by the label, ignoring case', async () => {
      const type = await makeType('Findable', { yearlyAllowanceDays: 2 });
      const res = await get(
        ownerCookie,
        `/leave-policy/changes?q=${encodeURIComponent(type.name.toUpperCase())}`,
      ).expect(200);
      expect(res.body.total).toBe(1);
      expect(res.body.items[0]).toMatchObject({
        label: type.name,
        action: 'CREATED',
      });
      const none = await get(
        ownerCookie,
        `/leave-policy/changes?q=no-such-label-${TAG}`,
      ).expect(200);
      expect(none.body).toMatchObject({ total: 0, items: [] });
      const wrongSubject = await get(
        ownerCookie,
        `/leave-policy/changes?q=${encodeURIComponent(type.name)}&subject=HOLIDAY`,
      ).expect(200);
      expect(wrongSubject.body.total).toBe(0);
    });

    it('counts the balance year in India: 00:30 on 1 January IST is 2027', async () => {
      const { user } = await person('FULL_TIME', null);
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(new Date('2026-12-31T19:00:00.000Z'));
        const login = await send('post', '', '/auth/login', {
          email: user.email,
          password: PASSWORD,
        });
        const cookie = (login.headers['set-cookie'] as unknown as string[])
          .find((c) => c.startsWith('fa_session='))!
          .split(';')[0];
        const after = await get(cookie, '/leaves/balances?pageSize=100').expect(
          200,
        );
        expect(after.body.items.length).toBeGreaterThan(0);
        expect(
          after.body.items.every((b: { year: number }) => b.year === 2027),
        ).toBe(true);
        vi.setSystemTime(new Date('2026-12-31T18:29:00.000Z'));
        const before = await get(
          cookie,
          '/leaves/balances?pageSize=100',
        ).expect(200);
        expect(
          before.body.items.every((b: { year: number }) => b.year === 2026),
        ).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
