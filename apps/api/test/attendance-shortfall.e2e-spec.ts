import { INestApplication } from '@nestjs/common';
import { APP_SETTINGS, ROLES } from '@fa/shared';
import request from 'supertest';
import { AppSettingsService } from './../src/app-settings/app-settings.service.js';
import { AttendanceService } from './../src/attendance/attendance.service.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { bootApp, createDeepa, sessionFor, userIds } from './helpers.js';

/** Break categories, auto break kept as BREAK, break allowances (T-2041) and the active-hours shortfall (T-1634). */
describe('Attendance shortfall and break category (e2e, T-1634)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const post = (cookie: string, path: string, body: object = {}) =>
    request(app.getHttpServer())
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  const get = (cookie: string, path: string) =>
    request(app.getHttpServer()).get(`/api/v1${path}`).set('Cookie', cookie);

  beforeAll(async () => {
    // Every file shares the settings, so the 24-hour target is stubbed for this app only.
    ({ app, prisma } = await bootApp({
      overrides: [
        {
          provide: AppSettingsService,
          useValue: {
            get: async (key: keyof typeof APP_SETTINGS) =>
              key === 'attendance.activeHoursTargetMinutes'
                ? 1440
                : APP_SETTINGS[key].default,
          },
        },
      ],
    }));
  });

  afterAll(async () => {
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

  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    return { boss, manager, tl, recruiter };
  }

  it('tells the assigned manager at check-out, and nobody else (ORG-060)', async () => {
    const { boss, manager, tl, recruiter } = await org();
    await post(await sessionFor(recruiter), '/attendance/check-out').expect(
      200,
    );
    const notices = await prisma.notification.findMany({
      where: {
        kind: 'SHORTFALL_RAISED',
        userId: { in: [boss.id, manager.id, tl.id, recruiter.id] },
      },
      select: { userId: true, message: true },
    });
    expect(notices).toHaveLength(1);
    expect(notices[0]?.userId).toBe(tl.id);
    expect(notices[0]?.message).toContain('under the hours target');
    // The Owner has no manager: a shortfall of theirs notifies no one.
    await post(await sessionFor(boss), '/attendance/check-out').expect(200);
    const bossNotices = await prisma.notification.count({
      where: { kind: 'SHORTFALL_RAISED', userId: boss.id },
    });
    expect(bossNotices).toBe(0);
  });

  it('the shift-end sweep raises one shortfall for a day never checked out, told once (T-2042)', async () => {
    const boss = await createDeepa('BOSS');
    const tl = await createDeepa('TL', boss.id);
    // 09:00 to 18:00 India time. A day long ago, so no other file's rows fall in the sweep's window.
    const recruiter = await createDeepa('RECRUITER', tl.id, {
      shiftStartMinute: 540,
      shiftEndMinute: 1080,
    });
    const day = await prisma.attendanceDay.create({
      data: {
        userId: recruiter.id,
        day: new Date('2001-03-14T00:00:00Z'),
        checkInAt: new Date('2001-03-14T03:30:00Z'),
        lateMinutes: 0,
      },
      select: { id: true },
    });
    const sweep = app.get(AttendanceService);
    const shortfalls = () =>
      prisma.attendanceShortfall.findMany({
        where: { attendanceDayId: day.id },
        select: { shortMinutes: true, targetMinutes: true, status: true },
      });
    const notices = () =>
      prisma.notification.count({
        where: { kind: 'SHORTFALL_RAISED', userId: tl.id },
      });

    // 17:30 India time: the shift has not ended.
    await sweep.sweepShortfalls(new Date('2001-03-14T12:00:00Z'));
    expect(await shortfalls()).toHaveLength(0);

    // 18:30: hours count to the shift end (9 hours), never to now.
    await sweep.sweepShortfalls(new Date('2001-03-14T13:00:00Z'));
    expect(await shortfalls()).toEqual([
      { shortMinutes: 1440 - 540, targetMinutes: 1440, status: 'PENDING' },
    ]);
    expect(await notices()).toBe(1);

    // A second tick, and two at once, raise and tell nothing more.
    await Promise.all([
      sweep.sweepShortfalls(new Date('2001-03-14T13:10:00Z')),
      sweep.sweepShortfalls(new Date('2001-03-14T13:10:00Z')),
    ]);
    expect(await shortfalls()).toHaveLength(1);
    expect(await notices()).toBe(1);
  });

  it('starts a lunch break, and a plain break when no category is sent', async () => {
    const { recruiter } = await org();
    const cookie = await sessionFor(recruiter);
    const lunch = await post(cookie, '/attendance/break/start', {
      category: 'LUNCH',
    }).expect(200);
    expect(lunch.body.breakCategory).toBe('LUNCH');
    await post(cookie, '/attendance/break/end').expect(200);
    const plain = await post(cookie, '/attendance/break/start').expect(200);
    expect(plain.body.breakCategory).toBe('BREAK');
    await post(cookie, '/attendance/break/end').expect(200);
    await post(cookie, '/attendance/break/start', { category: 'NAP' }).expect(
      400,
    );
  });

  it('a 40-minute lunch shows 10 minutes over the allowance, to the person and the lead; idle default is 5 (T-2041)', async () => {
    const { tl, recruiter } = await org();
    const cookie = await sessionFor(recruiter);
    const day = await prisma.attendanceDay.findFirstOrThrow({
      where: { userId: recruiter.id },
      select: { id: true },
    });
    const now = Date.now();
    await prisma.attendanceBreak.create({
      data: {
        attendanceDayId: day.id,
        category: 'LUNCH',
        startedAt: new Date(now - 50 * 60_000),
        endedAt: new Date(now - 10 * 60_000),
      },
    });
    const today = await get(cookie, '/attendance/today').expect(200);
    expect(today.body.idleMinutes).toBe(5);
    expect(today.body.record).toMatchObject({
      breakMinutes: 40,
      breakExcessMinutes: 10,
    });
    const team = await get(await sessionFor(tl), '/attendance/team').expect(
      200,
    );
    const row = team.body.items.find(
      (r: { person: { id: string } }) => r.person.id === recruiter.id,
    );
    expect(row.record.breakExcessMinutes).toBe(10);
  });

  it('raises a shortfall at check-out; the manager approves, others cannot, it is decided once', async () => {
    const { boss, manager, tl, recruiter } = await org();
    const rec = await sessionFor(recruiter);
    await post(rec, '/attendance/check-out').expect(200);

    const mgr = await sessionFor(manager);
    const list = await get(mgr, '/attendance/shortfalls?status=PENDING').expect(
      200,
    );
    const row = list.body.items.find(
      (r: { person: { id: string } }) => r.person.id === recruiter.id,
    );
    expect(row.shortMinutes).toBeGreaterThan(0);
    expect(row.targetMinutes).toBe(1440);
    expect(row.canDecide).toBe(false);

    // The team lead is the recruiter's own manager, so may decide.
    const tlCookie = await sessionFor(tl);
    const tlList = await get(tlCookie, '/attendance/shortfalls').expect(200);
    const tlRow = tlList.body.items.find(
      (r: { id: string }) => r.id === row.id,
    );
    expect(tlRow.canDecide).toBe(true);

    // The team view carries the day's shortfall for the lead to decide (T-1690).
    const team = await get(tlCookie, '/attendance/team').expect(200);
    const teamRow = team.body.items.find(
      (r: { person: { id: string } }) => r.person.id === recruiter.id,
    );
    expect(teamRow.shortfall).toMatchObject({
      id: row.id,
      status: 'PENDING',
      canDecide: true,
    });

    // A recruiter has no access to the board.
    await get(rec, '/attendance/shortfalls').expect(403);
    // Reject needs a reason.
    await post(tlCookie, `/attendance/shortfalls/${row.id}/reject`, {}).expect(
      400,
    );
    // The Manager (two levels up) is not the person's manager: seen, not decided.
    await post(mgr, `/attendance/shortfalls/${row.id}/approve`, {
      note: 'ok',
    }).expect(403);

    const done = await post(
      tlCookie,
      `/attendance/shortfalls/${row.id}/reject`,
      { note: 'No reason given.' },
    ).expect(200);
    expect(done.body.status).toBe('REJECTED');
    expect(done.body.decidedBy.id).toBe(tl.id);
    expect(done.body.canDecide).toBe(false);
    expect(done.body.countsAsHalfDay).toBe(false);
    // The person is told of the decision, once (T-1690).
    const decided = await prisma.notification.findMany({
      where: { kind: 'SHORTFALL_DECIDED', userId: recruiter.id },
      select: { message: true },
    });
    expect(decided).toHaveLength(1);
    expect(decided[0]?.message).toContain('stays a full day');
    await post(
      await sessionFor(boss),
      `/attendance/shortfalls/${row.id}/approve`,
      { note: 'late approve' },
    ).expect(409);
  });

  it('an approved shortfall counts the day as a half day in the month view; pending does not (T-1726)', async () => {
    const { tl, manager, recruiter } = await org();
    const rec = await sessionFor(recruiter);
    await post(rec, '/attendance/check-out').expect(200);
    const month = new Date().toISOString().slice(0, 7);
    const before = await get(
      await sessionFor(manager),
      `/attendance/month?month=${month}&userId=${recruiter.id}`,
    ).expect(200);
    expect(before.body.summary.shortfallHalfDays).toBe(0);
    const tlCookie = await sessionFor(tl);
    const list = await get(tlCookie, '/attendance/shortfalls?status=PENDING');
    const row = list.body.items.find(
      (r: { person: { id: string } }) => r.person.id === recruiter.id,
    );
    // A half day needs a remark: none, or a blank one, is refused and the shortfall stays pending.
    await post(tlCookie, `/attendance/shortfalls/${row.id}/approve`).expect(
      400,
    );
    await post(tlCookie, `/attendance/shortfalls/${row.id}/approve`, {
      note: '   ',
    }).expect(400);
    const done = await post(
      tlCookie,
      `/attendance/shortfalls/${row.id}/approve`,
      { note: '  Client call ran over.  ' },
    ).expect(200);
    expect(done.body.countsAsHalfDay).toBe(true);
    expect(done.body.note).toBe('Client call ran over.');
    const stored = await prisma.attendanceShortfall.findFirstOrThrow({
      where: { id: row.id },
      select: { status: true, note: true, decidedById: true },
    });
    expect(stored).toEqual({
      status: 'APPROVED',
      note: 'Client call ran over.',
      decidedById: tl.id,
    });
    const after = await get(
      tlCookie,
      `/attendance/month?month=${month}&userId=${recruiter.id}`,
    ).expect(200);
    expect(after.body.summary.shortfallHalfDays).toBe(1);
    expect(
      after.body.days.filter(
        (x: { shortfallHalfDay: boolean }) => x.shortfallHalfDay,
      ),
    ).toHaveLength(1);
  });
});
