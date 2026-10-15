import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { hashPassword } from './../src/auth/password.js';
import { kolkataMinuteOfDay } from './../src/auth/shift.js';
import { indiaDay } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const PASSWORD = 'correct-horse-battery';

type TestUser = { id: string; email: string; role: Role };

/** `minute` moved by `delta` minutes, wrapped to a minute of the day. */
const wrap = (minute: number, delta: number) =>
  (((minute + delta) % 1440) + 1440) % 1440;

describe('Attendance and leave (e2e, T-402)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const userIds: string[] = [];

  async function createDeepa(
    role: Role,
    reportsToId: string | null = null,
    shift: { shiftStartMinute: number; shiftEndMinute: number } | null = null,
  ): Promise<TestUser> {
    const user = await prisma.user.create({
      data: {
        name: 'Deepa',
        email: `deepa+${randomUUID()}@example.test`,
        passwordHash: await hashPassword(PASSWORD),
        role,
        reportsToId,
        ...shift,
      },
      select: { id: true, email: true, role: true },
    });
    userIds.push(user.id);
    return user;
  }

  /** Signs in as this user and returns the `fa_session=...` cookie. */
  async function sessionFor(user: TestUser) {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email: user.email, password: PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    return header.find((c) => c.startsWith('fa_session='))!.split(';')[0];
  }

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

  const LEAVE = {
    startDate: '2030-01-14',
    endDate: '2030-01-15',
    reason: 'Family function',
  };

  /** Asks for leave as `user` and returns its body. */
  async function askLeave(user: TestUser, body: object = LEAVE) {
    const res = await post(await sessionFor(user), '/leaves', body);
    // The body in the message says why, when this fails (T-025).
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { id: string; status: string };
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    // Listen on 127.0.0.1 ourselves (T-025).
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);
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
    it('signing in does not create a check-in (acceptance)', async () => {
      const { recruiter } = await org();
      const cookie = await sessionFor(recruiter);
      expect(
        await prisma.attendanceDay.count({ where: { userId: recruiter.id } }),
      ).toBe(0);
      const res = await get(cookie, '/attendance/today').expect(200);
      expect(res.body).toMatchObject({
        day: indiaDay(new Date()),
        shiftStart: null,
        shiftEnd: null,
        status: 'NOT_CHECKED_IN',
        record: null,
      });
    });

    it('checks in once a day, then out once (200, then 409)', async () => {
      const { recruiter } = await org();
      const cookie = await sessionFor(recruiter);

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
      const res = await post(
        await sessionFor(tl),
        '/attendance/check-in',
      ).expect(200);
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

  describe('GET /attendance', () => {
    it("shows a recruiter their own days and a TL their team's", async () => {
      const { tl, recruiter, otherTl } = await org();
      const recruiterCookie = await sessionFor(recruiter);
      await post(recruiterCookie, '/attendance/check-in').expect(200);
      await post(await sessionFor(otherTl), '/attendance/check-in').expect(200);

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
      const res = await post(
        await sessionFor(recruiter),
        '/leaves',
        body,
      ).expect(400);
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
    const notifications = async (user: TestUser) =>
      (await get(await sessionFor(user), '/notifications').expect(200)).body
        .items as { kind: string; message: string; readAt: string | null }[];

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
