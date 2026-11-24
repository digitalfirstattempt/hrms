import { INestApplication } from '@nestjs/common';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import { kolkataMinuteOfDay } from './../src/auth/shift.js';
import { indiaDay, toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  PASSWORD,
  forgetCheckIns,
  sessionFor,
  userIds,
  leaveFields,
} from './helpers.js';

/** `minute` moved by `delta` minutes, wrapped to a minute of the day. */
const wrap = (minute: number, delta: number) =>
  (((minute + delta) % 1440) + 1440) % 1440;

describe('Attendance and leave (e2e, T-402)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());

  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);

  const post = (cookie: string, path: string, body: object = {}) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);

  /** Owner → Manager → TL → Recruiter, plus a second TL under the same Manager. */
  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    const otherTl = await createDeepa('TL', manager.id);
    return { boss, manager, tl, recruiter, otherTl };
  }

  /** `leaveTypeId` is the seeded 'General' type, set in `beforeAll`. */
  const LEAVE = {
    leaveTypeId: '',
    startDate: '2030-01-14',
    endDate: '2030-01-15',
    reason: 'Family function',
  };

  /** Asks for leave as `user` (on the General type unless the body names one) and returns its body. */
  async function askLeave(user: TestUser, body: object = LEAVE) {
    const res = await post(await sessionFor(user), '/leaves', {
      leaveTypeId: LEAVE.leaveTypeId,
      ...body,
    });
    // The body in the message says why, when this fails (T-025).
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { id: string; status: string };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    LEAVE.leaveTypeId = (
      await leaveFields(prisma, LEAVE.startDate, LEAVE.endDate)
    ).leaveTypeId;
  });

  afterAll(async () => {
    // Only this spec's rows: notifications, audit rows, leave, attendance, then users (lowest rung first).
    await prisma.notification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.leaveStatusChange.deleteMany({
      where: { leaveRequest: { userId: { in: userIds } } },
    });
    await prisma.leaveRequest.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.loginWindow.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.attendanceDay.deleteMany({
      where: { userId: { in: userIds } },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('check-in', () => {
    it('signing in checks the person in for the day, once (acceptance, T-818)', async () => {
      const { recruiter } = await org();
      expect(
        await prisma.attendanceDay.count({ where: { userId: recruiter.id } }),
      ).toBe(0);
      const cookie = await sessionFor(recruiter);
      expect(
        await prisma.attendanceDay.count({ where: { userId: recruiter.id } }),
      ).toBe(1);
      // A second sign-in (another device) does not write a second row or move the time.
      const first = await prisma.attendanceDay.findFirstOrThrow({
        where: { userId: recruiter.id },
      });
      await http()
        .post('/api/v1/auth/login')
        .set('X-Requested-With', 'fetch')
        .send({ email: recruiter.email, password: 'wrong-password-123' })
        .expect(401);
      await http()
        .post('/api/v1/auth/login')
        .set('X-Requested-With', 'fetch')
        .send({ email: recruiter.email, password: PASSWORD })
        .expect(200);
      const rows = await prisma.attendanceDay.findMany({
        where: { userId: recruiter.id },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]?.checkInAt).toEqual(first.checkInAt);
      const res = await get(cookie, '/attendance/today').expect(200);
      expect(res.body).toMatchObject({
        day: indiaDay(new Date()),
        shiftStart: null,
        shiftEnd: null,
        status: 'CHECKED_IN',
        breakAuto: false,
        idleMinutes: 5,
        record: { checkOutAt: null, lateMinutes: null, breakMinutes: 0 },
      });
    });

    it('a wrong password writes no check-in', async () => {
      const { recruiter } = await org();
      await http()
        .post('/api/v1/auth/login')
        .set('X-Requested-With', 'fetch')
        .send({ email: recruiter.email, password: 'wrong-password-123' })
        .expect(401);
      expect(
        await prisma.attendanceDay.count({ where: { userId: recruiter.id } }),
      ).toBe(0);
    });

    it('a whole day of approved leave refuses sign-in and the button until a login window covers it (T-2330)', async () => {
      const { manager, recruiter } = await org();
      const today = indiaDay(new Date());
      // An open session from before the leave was approved; the leave then ends it at the next request.
      const cookie = await sessionFor(recruiter);
      await forgetCheckIns(prisma, recruiter);
      await prisma.leaveRequest.create({
        data: {
          userId: recruiter.id,
          startDate: toDbDate(today),
          endDate: toDbDate(today),
          ...(await leaveFields(prisma, today, today)),
          reason: 'Family function',
          status: 'APPROVED',
        },
      });
      const signIn = () =>
        http()
          .post('/api/v1/auth/login')
          .set('X-Requested-With', 'fetch')
          .send({ email: recruiter.email, password: PASSWORD });
      expect((await signIn().expect(403)).body.code).toBe('ON_LEAVE');
      expect(
        await prisma.loginRecord.count({
          where: { userId: recruiter.id, result: 'ON_LEAVE' },
        }),
      ).toBe(1);
      expect(
        await prisma.attendanceDay.count({ where: { userId: recruiter.id } }),
      ).toBe(0);
      expect(
        (await get(cookie, '/attendance/today').expect(200)).body.status,
      ).toBe('ON_LEAVE');
      expect(
        (await post(cookie, '/attendance/check-in').expect(403)).body.code,
      ).toBe('ON_LEAVE');
      await prisma.loginWindow.create({
        data: {
          userId: recruiter.id,
          startDate: toDbDate(today),
          endDate: toDbDate(today),
          reason: 'Urgent month-end work',
          grantedById: manager.id,
        },
      });
      await signIn().expect(200);
      await post(cookie, '/attendance/check-in').expect(200);
    });

    it('the button is the fallback: checks in once a day, then out once (200, then 409)', async () => {
      const { recruiter } = await org();
      const cookie = await sessionFor(recruiter);
      // Signing in checked them in (T-818); clear it to reach the day's start.
      await forgetCheckIns(prisma, recruiter);

      const early = await post(cookie, '/attendance/check-out').expect(409);
      expect(early.body.message).toBe(
        "You haven't checked in today. Check in first.",
      );

      const inRes = await post(cookie, '/attendance/check-in').expect(200);
      expect(inRes.body).toMatchObject({
        status: 'CHECKED_IN',
        record: { checkOutAt: null, lateMinutes: null, workedMinutes: null },
      });
      const again = await post(cookie, '/attendance/check-in').expect(409);
      expect(again.body.message).toBe('You have already checked in today.');

      const outRes = await post(cookie, '/attendance/check-out').expect(200);
      expect(outRes.body.status).toBe('CHECKED_OUT');
      expect(outRes.body.record.checkOutAt).toEqual(expect.any(String));
      expect(outRes.body.record.workedMinutes).toBe(0);
      await post(cookie, '/attendance/check-out').expect(409);
    });

    it('marks the minutes late from the shift start', async () => {
      const boss = await createDeepa('BOSS');
      const now = kolkataMinuteOfDay(new Date());
      // Started two hours ago, ends in two hours: inside the shift, 120 minutes late.
      const tl = await createDeepa('TL', boss.id, {
        shiftStartMinute: wrap(now, -120),
        shiftEndMinute: wrap(now, 120),
      });
      // Signing in is the check-in (T-818), so the late mark is from the sign-in time.
      const res = await get(await sessionFor(tl), '/attendance/today').expect(
        200,
      );
      expect(res.body.status).toBe('CHECKED_IN');
      expect(res.body.shiftStart).toMatch(/^\d{2}:\d{2}$/);
      // A minute may tick over between reading the clock and checking in.
      expect([120, 121]).toContain(res.body.record.lateMinutes);
    });

    it('needs X-Requested-With (403)', async () => {
      const { recruiter } = await org();
      await http()
        .post('/api/v1/attendance/check-in')
        .set('Cookie', await sessionFor(recruiter))
        .expect(403);
    });
  });

  describe('idle breaks and hours (T-818, D-156)', () => {
    const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);

    it('starts an automatic break at the idle time, ends with the next input, and the hours drop it', async () => {
      const { recruiter, tl } = await org();
      const cookie = await sessionFor(recruiter);
      // Checked in 3 hours ago, so there is room for a break to be backdated.
      await prisma.attendanceDay.updateMany({
        where: { userId: recruiter.id },
        data: { checkInAt: minutesAgo(180) },
      });

      const started = await post(cookie, '/attendance/idle', {
        idleSince: minutesAgo(40).toISOString(),
      }).expect(200);
      expect(started.body.breakAuto).toBe(true);
      expect(started.body.breakStartedAt).toEqual(expect.any(String));
      // A second report while on the break is the usual 409.
      await post(cookie, '/attendance/idle', {
        idleSince: minutesAgo(30).toISOString(),
      }).expect(409);
      // The board shows them on a break.
      const board = await get(await sessionFor(tl), '/attendance/team').expect(
        200,
      );
      expect(
        board.body.items.find(
          (i: { person: { id: string } }) => i.person.id === recruiter.id,
        ),
      ).toMatchObject({ status: 'CHECKED_IN' });

      const ended = await post(cookie, '/attendance/break/end').expect(200);
      expect(ended.body.breakStartedAt).toBeNull();
      expect(ended.body.breakAuto).toBe(false);
      // About 40 minutes (a minute may tick over).
      expect(ended.body.record.breakMinutes).toBeGreaterThanOrEqual(39);
      expect(ended.body.record.breakMinutes).toBeLessThanOrEqual(41);
      expect(ended.body.record.workedMinutes).toBeNull();

      const out = await post(cookie, '/attendance/check-out').expect(200);
      expect(
        out.body.record.workedMinutes + out.body.record.breakMinutes,
      ).toBeGreaterThanOrEqual(179);
      expect(out.body.record.workedMinutes).toBeLessThanOrEqual(141);
      expect(out.body.record.workedMinutes).toBeGreaterThanOrEqual(138);
    });

    it('holds a client time before the check-in at the check-in, and a future time at now', async () => {
      const { recruiter } = await org();
      const cookie = await sessionFor(recruiter);
      const row = await prisma.attendanceDay.findFirstOrThrow({
        where: { userId: recruiter.id },
      });
      await post(cookie, '/attendance/idle', {
        idleSince: new Date(
          row.checkInAt.getTime() - 5 * 3_600_000,
        ).toISOString(),
      }).expect(200);
      const first = await prisma.attendanceBreak.findFirstOrThrow({
        where: { attendanceDayId: row.id },
      });
      expect(first.startedAt).toEqual(row.checkInAt);
      expect(first.auto).toBe(true);
      await post(cookie, '/attendance/break/end').expect(200);
      await post(cookie, '/attendance/idle', {
        idleSince: new Date(Date.now() + 3_600_000).toISOString(),
      }).expect(200);
      const second = await prisma.attendanceBreak.findFirstOrThrow({
        where: { attendanceDayId: row.id, endedAt: null },
      });
      expect(second.startedAt.getTime()).toBeLessThanOrEqual(Date.now());
      const closed = await prisma.attendanceBreak.findUniqueOrThrow({
        where: { id: first.id },
      });
      expect(second.startedAt.getTime()).toBeGreaterThanOrEqual(
        closed.endedAt!.getTime(),
      );
    });

    it('is 409 with no check-in, 400 for a bad time, and needs X-Requested-With', async () => {
      const { recruiter } = await org();
      const cookie = await sessionFor(recruiter);
      await post(cookie, '/attendance/idle', {
        idleSince: 'not a time',
      }).expect(400);
      await post(cookie, '/attendance/idle', {}).expect(400);
      await http()
        .post('/api/v1/attendance/idle')
        .set('Cookie', cookie)
        .send({ idleSince: new Date().toISOString() })
        .expect(403);
      await forgetCheckIns(prisma, recruiter);
      const res = await post(cookie, '/attendance/idle', {
        idleSince: new Date().toISOString(),
      }).expect(409);
      expect(res.body.message).toBe('Check in before you start a break.');
    });

    it('the idle report is not activity, so a person away stays Idle', async () => {
      const { recruiter } = await org();
      const cookie = await sessionFor(recruiter);
      await post(cookie, '/attendance/idle', {
        idleSince: new Date().toISOString(),
      }).expect(200);
      expect(
        await prisma.userPresence.count({ where: { userId: recruiter.id } }),
      ).toBe(0);
    });

    it('month totals and the list take breaks out of the hours', async () => {
      const { recruiter } = await org();
      const cookie = await sessionFor(recruiter);
      const today = indiaDay(new Date());
      const row = await prisma.attendanceDay.findFirstOrThrow({
        where: { userId: recruiter.id },
      });
      const checkIn = new Date(Date.now() - 4 * 3_600_000);
      await prisma.attendanceDay.update({
        where: { id: row.id },
        data: {
          checkInAt: checkIn,
          checkOutAt: new Date(checkIn.getTime() + 3_600_000 * 3),
        },
      });
      await prisma.attendanceBreak.create({
        data: {
          attendanceDayId: row.id,
          startedAt: new Date(checkIn.getTime() + 3_600_000),
          endedAt: new Date(checkIn.getTime() + 3_600_000 + 30 * 60_000),
          auto: true,
        },
      });
      const list = await get(cookie, '/attendance').expect(200);
      expect(list.body.items[0].workedMinutes).toBe(150);
      expect(list.body.items[0].breakMinutes).toBe(30);
      const month = await get(
        cookie,
        `/attendance/month?month=${today.slice(0, 7)}`,
      ).expect(200);
      const day = month.body.days.find(
        (d: { day: string }) => d.day === row.day.toISOString().slice(0, 10),
      );
      expect(day.workedMinutes).toBe(150);
      expect(month.body.summary.workedMinutes).toBe(150);
    });
  });

  describe('GET /attendance', () => {
    it("shows a recruiter their own days and a TL their team's", async () => {
      const { tl, recruiter, otherTl } = await org();
      const recruiterCookie = await sessionFor(recruiter);
      await sessionFor(otherTl); // signing in checks them in (T-818)

      const own = await get(recruiterCookie, '/attendance').expect(200);
      expect(
        own.body.items.map((d: { person: { id: string } }) => d.person.id),
      ).toEqual([recruiter.id]);

      const team = await get(
        await sessionFor(tl),
        `/attendance?userId=${recruiter.id}`,
      ).expect(200);
      expect(team.body.total).toBe(1);

      // Out of scope: the other TL's days are not in this TL's list.
      const other = await get(
        await sessionFor(tl),
        `/attendance?userId=${otherTl.id}`,
      ).expect(200);
      expect(other.body).toMatchObject({ items: [], total: 0 });
    });

    it('rejects a bad date (400)', async () => {
      const { recruiter } = await org();
      await get(
        await sessionFor(recruiter),
        '/attendance?from=10-10-2026',
      ).expect(400);
    });
  });

  describe('GET /attendance/team', () => {
    it('shows a TL their team for a day, with leave', async () => {
      const { boss, tl, recruiter } = await org();
      const date = '2030-01-14';
      const leave = await askLeave(recruiter, {
        startDate: date,
        endDate: date,
        reason: 'Doctor',
      });
      const tlCookie = await sessionFor(tl);
      await post(tlCookie, `/leaves/${leave.id}/approve`).expect(200);

      const res = await get(tlCookie, `/attendance/team?date=${date}`).expect(
        200,
      );
      expect(res.body.total).toBe(2);
      const byId = Object.fromEntries(
        res.body.items.map((row: { person: { id: string } }) => [
          row.person.id,
          row,
        ]),
      );
      expect(byId[recruiter.id]).toMatchObject({ status: 'ON_LEAVE' });
      expect(byId[tl.id]).toMatchObject({ status: 'NOT_CHECKED_IN' });

      // The Owner sees everyone, this org included.
      const all = await get(
        await sessionFor(boss),
        `/attendance/team?date=${date}&pageSize=100`,
      ).expect(200);
      expect(all.body.total).toBeGreaterThanOrEqual(5);
    });

    it.each<Role>(['RECRUITER', 'ACCOUNTS'])(
      'refuses a %s (403)',
      async (role) => {
        const boss = await createDeepa('BOSS');
        const user = await createDeepa(role, boss.id);
        await get(await sessionFor(user), '/attendance/team').expect(403);
      },
    );

    it('rejects a bad date (400)', async () => {
      const { tl } = await org();
      await get(
        await sessionFor(tl),
        '/attendance/team?date=2026-13-01',
      ).expect(400);
    });
  });

  describe('POST /leaves', () => {
    it('asks for leave as pending with a first audit row (201)', async () => {
      const { recruiter, tl } = await org();
      const res = await post(await sessionFor(recruiter), '/leaves', {
        ...LEAVE,
        reason: '  Family function ',
      }).expect(201);
      expect(res.body).toMatchObject({
        person: { id: recruiter.id, role: 'RECRUITER' },
        startDate: '2030-01-14',
        endDate: '2030-01-15',
        days: 2,
        reason: 'Family function',
        status: 'PENDING',
        canDecide: false,
        canCancel: true,
        history: [{ fromStatus: null, toStatus: 'PENDING' }],
      });

      const toDecide = await get(
        await sessionFor(tl),
        '/leaves?toDecide=true',
      ).expect(200);
      expect(toDecide.body.items).toEqual([
        expect.objectContaining({ id: res.body.id, canDecide: true }),
      ]);
    });

    it.each([
      [{ ...LEAVE, reason: ' ' }, 'Say why you need the leave.'],
      [
        { ...LEAVE, startDate: '2030-01-16' },
        'The last day must be on or after the first day.',
      ],
      [
        { ...LEAVE, endDate: '2030-02-14' },
        'One request can cover at most 31 days. Split longer leave into several requests.',
      ],
    ])('refuses %o (400)', async (body, message) => {
      const { recruiter } = await org();
      const res = await post(await sessionFor(recruiter), '/leaves', {
        ...body,
        leaveTypeId: LEAVE.leaveTypeId,
      }).expect(400);
      expect([res.body.message].flat()).toContain(message);
    });

    it('refuses leave overlapping leave already asked for (409)', async () => {
      const { recruiter } = await org();
      await askLeave(recruiter);
      await post(await sessionFor(recruiter), '/leaves', {
        ...LEAVE,
        startDate: '2030-01-15',
        endDate: '2030-01-20',
      }).expect(409);
    });
  });

  describe('leave notifications (T-418, D-019)', () => {
    // Leave notices only: other specs raise Owner-wide notices (write-offs, vendor tickets) at the same time.
    const notifications = async (user: TestUser) =>
      (
        (await get(await sessionFor(user), '/notifications').expect(200)).body
          .items as { kind: string; message: string; readAt: string | null }[]
      ).filter((n) => n.kind.startsWith('LEAVE_'));

    it("a recruiter's leave request notifies their TL; the TL's approval notifies the recruiter (acceptance)", async () => {
      const { tl, recruiter, manager, otherTl } = await org();
      const leave = await askLeave(recruiter);

      expect(await notifications(tl)).toEqual([
        expect.objectContaining({
          kind: 'LEAVE_ASKED',
          message: 'Deepa asked for leave: 14 Jan 2030 to 15 Jan 2030 (2 days)',
          readAt: null,
        }),
      ]);
      // Only the approver is told: not the Manager above, not another TL, not the person.
      expect(await notifications(manager)).toEqual([]);
      expect(await notifications(otherTl)).toEqual([]);
      expect(await notifications(recruiter)).toEqual([]);

      await post(await sessionFor(tl), `/leaves/${leave.id}/approve`).expect(
        200,
      );
      expect(await notifications(recruiter)).toEqual([
        expect.objectContaining({
          kind: 'LEAVE_DECIDED',
          message: 'Deepa approved your leave: 14 Jan 2030 to 15 Jan 2030',
        }),
      ]);
      // Deciding is not notified back to the decider.
      expect(await notifications(tl)).toHaveLength(1);
    });

    it('a rejection notifies the person with the reason', async () => {
      const { tl, recruiter } = await org();
      const leave = await askLeave(recruiter);
      await post(await sessionFor(tl), `/leaves/${leave.id}/reject`, {
        note: 'Month end',
      }).expect(200);
      const [decided] = await notifications(recruiter);
      expect(decided).toMatchObject({
        kind: 'LEAVE_DECIDED',
        message:
          'Deepa rejected your leave: 14 Jan 2030 to 15 Jan 2030. Month end',
      });
    });

    it("a Manager's leave notifies the Owner; the Owner's own leave notifies nobody and their own decision is not echoed", async () => {
      const { boss, manager } = await org();
      const leave = await askLeave(manager);
      expect(await notifications(boss)).toEqual([
        expect.objectContaining({ kind: 'LEAVE_ASKED' }),
      ]);
      const ownerLeave = await askLeave(boss);
      await post(
        await sessionFor(boss),
        `/leaves/${ownerLeave.id}/approve`,
      ).expect(200);
      expect(await notifications(boss)).toHaveLength(1);
      await post(await sessionFor(boss), `/leaves/${leave.id}/approve`).expect(
        200,
      );
      expect(await notifications(manager)).toEqual([
        expect.objectContaining({ kind: 'LEAVE_DECIDED' }),
      ]);
    });

    it('a refused decision writes nothing', async () => {
      const { tl, recruiter, manager } = await org();
      const leave = await askLeave(recruiter);
      await post(
        await sessionFor(manager),
        `/leaves/${leave.id}/approve`,
      ).expect(403);
      expect(await notifications(recruiter)).toEqual([]);
      expect(await notifications(tl)).toHaveLength(1);
    });

    it('a recruiter cancelling pending leave notifies their TL, and only their TL (T-423, acceptance)', async () => {
      const { tl, recruiter, manager, otherTl } = await org();
      const leave = await askLeave(recruiter);
      await post(
        await sessionFor(recruiter),
        `/leaves/${leave.id}/cancel`,
      ).expect(200);
      expect(await notifications(tl)).toEqual([
        expect.objectContaining({
          kind: 'LEAVE_CANCELLED',
          message: 'Deepa cancelled their leave: 14 Jan 2030 to 15 Jan 2030',
          readAt: null,
        }),
        expect.objectContaining({ kind: 'LEAVE_ASKED' }),
      ]);
      // Not echoed to the person, not sent to the Manager above or another TL.
      expect(await notifications(recruiter)).toEqual([]);
      expect(await notifications(manager)).toEqual([]);
      expect(await notifications(otherTl)).toEqual([]);
    });

    it('a stored former mute hides nothing: every kind is written (T-2335, D-22335)', async () => {
      const { tl, recruiter } = await org();
      // The TL turned off cancellations; a mute stored for the approval request itself is ignored.
      await prisma.user.update({
        where: { id: tl.id },
        data: { mutedNotificationKinds: ['LEAVE_CANCELLED', 'LEAVE_ASKED'] },
      });
      const leave = await askLeave(recruiter);
      await post(
        await sessionFor(recruiter),
        `/leaves/${leave.id}/cancel`,
      ).expect(200);
      expect((await notifications(tl)).map((n) => n.kind).sort()).toEqual([
        'LEAVE_ASKED',
        'LEAVE_CANCELLED',
      ]);
    });

    it('cancelling approved leave that has not started also notifies the approver', async () => {
      const { tl, recruiter } = await org();
      const leave = await askLeave(recruiter);
      await post(await sessionFor(tl), `/leaves/${leave.id}/approve`).expect(
        200,
      );
      await post(
        await sessionFor(recruiter),
        `/leaves/${leave.id}/cancel`,
      ).expect(200);
      expect((await notifications(tl)).map((n) => n.kind).sort()).toEqual([
        'LEAVE_ASKED',
        'LEAVE_CANCELLED',
      ]);
    });

    it('a refused cancel writes nothing; the Owner cancelling or an archived manager notifies nobody', async () => {
      const { boss, tl, recruiter } = await org();
      const leave = await askLeave(recruiter);
      // Someone else's leave: refused, so nothing is written.
      await post(await sessionFor(tl), `/leaves/${leave.id}/cancel`).expect(
        403,
      );
      expect(await notifications(tl)).toHaveLength(1);

      // The Owner has no manager.
      const ownerLeave = await askLeave(boss);
      await post(
        await sessionFor(boss),
        `/leaves/${ownerLeave.id}/cancel`,
      ).expect(200);
      expect(await notifications(boss)).toEqual([]);

      // An archived manager is skipped, as when asking.
      await prisma.user.update({
        where: { id: tl.id },
        data: { archivedAt: new Date() },
      });
      await post(
        await sessionFor(recruiter),
        `/leaves/${leave.id}/cancel`,
      ).expect(200);
      expect(
        await prisma.notification.count({
          where: { userId: tl.id, kind: 'LEAVE_CANCELLED' },
        }),
      ).toBe(0);
    });
  });

  describe('approve, reject, cancel', () => {
    it('lets the TL approve their recruiter, with an audit row (200), once (409)', async () => {
      const { tl, recruiter } = await org();
      const leave = await askLeave(recruiter);
      const cookie = await sessionFor(tl);
      const res = await post(cookie, `/leaves/${leave.id}/approve`, {
        note: 'Enjoy',
      }).expect(200);
      expect(res.body).toMatchObject({
        status: 'APPROVED',
        canDecide: false,
        history: [
          { toStatus: 'PENDING' },
          {
            fromStatus: 'PENDING',
            toStatus: 'APPROVED',
            changedBy: { id: tl.id },
            note: 'Enjoy',
          },
        ],
      });
      await post(cookie, `/leaves/${leave.id}/reject`, { note: 'No' }).expect(
        409,
      );
    });

    it('needs a reason to reject (400)', async () => {
      const { tl, recruiter } = await org();
      const leave = await askLeave(recruiter);
      await post(await sessionFor(tl), `/leaves/${leave.id}/reject`).expect(
        400,
      );
    });

    it('refuses a recruiter deciding (403), another TL (404) and the Manager above the TL (403)', async () => {
      const { manager, recruiter, otherTl } = await org();
      const leave = await askLeave(recruiter);
      await post(
        await sessionFor(recruiter),
        `/leaves/${leave.id}/approve`,
      ).expect(403);
      await post(
        await sessionFor(otherTl),
        `/leaves/${leave.id}/approve`,
      ).expect(404);
      const res = await post(
        await sessionFor(manager),
        `/leaves/${leave.id}/approve`,
      ).expect(403);
      expect(res.body.message).toBe(
        'Only their manager or the Owner can approve or reject this leave.',
      );
    });

    it("lets the Owner decide a Manager's leave", async () => {
      const { boss, manager } = await org();
      const leave = await askLeave(manager);
      await post(
        await sessionFor(manager),
        `/leaves/${leave.id}/approve`,
      ).expect(403);
      await post(await sessionFor(boss), `/leaves/${leave.id}/reject`, {
        note: 'Quarter end',
      }).expect(200);
    });

    it('lets only the person cancel, while it is open (200, 403, 409)', async () => {
      const { tl, recruiter } = await org();
      const leave = await askLeave(recruiter);
      const cookie = await sessionFor(recruiter);
      await post(await sessionFor(tl), `/leaves/${leave.id}/cancel`).expect(
        403,
      );
      const res = await post(cookie, `/leaves/${leave.id}/cancel`).expect(200);
      expect(res.body).toMatchObject({ status: 'CANCELLED', canCancel: false });
      await post(cookie, `/leaves/${leave.id}/cancel`).expect(409);
    });

    it('rejects a bad id (400)', async () => {
      const { tl } = await org();
      await post(await sessionFor(tl), '/leaves/not-a-uuid/approve').expect(
        400,
      );
    });
  });
});
