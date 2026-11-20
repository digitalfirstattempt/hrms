import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { indiaDay } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  bootApp,
  createDeepa,
  PASSWORD,
  sessionFor,
  userIds,
} from './helpers.js';

describe('Attendance sign-out, month totals and CSV export (e2e, T-2043)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());

  /** A fresh sign-in (not the cached `sessionFor` cookie, which a sign-out would end). */
  async function signIn(user: { email: string }): Promise<string> {
    const res = await http()
      .post('/api/v1/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email: user.email, password: PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    return header.find((c) => c.startsWith('fa_session='))!.split(';')[0];
  }

  const signOut = (cookie: string) =>
    http()
      .post('/api/v1/auth/logout')
      .set('X-Requested-With', 'fetch')
      .set('Cookie', cookie)
      .expect(204);

  const todayRow = (userId: string) =>
    prisma.attendanceDay.findFirst({
      where: { userId, day: new Date(`${indiaDay(new Date())}T00:00:00.000Z`) },
      include: { breaks: { orderBy: { startedAt: 'asc' } } },
    });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.attendanceDay.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.userSession.deleteMany({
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

  it('signing out closes the open day, and signing in again opens it with the time away left out (acceptance)', async () => {
    const boss = await createDeepa('BOSS');
    const recruiter = await createDeepa('RECRUITER', boss.id);
    const cookie = await signIn(recruiter);
    const open = await todayRow(recruiter.id);
    expect(open?.checkOutAt).toBeNull();

    // An open break ends with the day.
    await http()
      .post('/api/v1/attendance/break/start')
      .set('X-Requested-With', 'fetch')
      .set('Cookie', cookie)
      .send({ category: 'LUNCH' })
      .expect(200);
    await signOut(cookie);
    const closed = await todayRow(recruiter.id);
    expect(closed?.checkOutAt).not.toBeNull();
    expect(closed?.checkOutBySignOut).toBe(true);
    expect(closed?.breaks.every((b) => b.endedAt !== null)).toBe(true);
    // The screens are told (T-2092, D-2272): the history and the month view say the sign-out closed it.
    const day = indiaDay(new Date());
    const bossCookie = await sessionFor(boss);
    const history = await http()
      .get(`/api/v1/attendance?userId=${recruiter.id}&from=${day}&to=${day}`)
      .set('Cookie', bossCookie)
      .expect(200);
    expect(history.body.items[0].checkOutBySignOut).toBe(true);
    const month = await http()
      .get(
        `/api/v1/attendance/month?month=${day.slice(0, 7)}&userId=${recruiter.id}`,
      )
      .set('Cookie', bossCookie)
      .expect(200);
    const monthDay = (
      month.body.days as { day: string; checkOutBySignOut: boolean }[]
    ).find((d) => d.day === day);
    expect(monthDay?.checkOutBySignOut).toBe(true);
    // No shortfall at sign-out: the shift-end sweep judges the day.
    expect(
      await prisma.attendanceShortfall.count({
        where: { attendanceDayId: closed!.id },
      }),
    ).toBe(0);

    const again = await signIn(recruiter);
    const reopened = await todayRow(recruiter.id);
    expect(reopened?.checkOutAt).toBeNull();
    expect(reopened?.checkOutBySignOut).toBe(false);
    expect(reopened?.checkInAt).toEqual(closed?.checkInAt);
    const away = reopened?.breaks.find((b) => b.signedOut);
    expect(away?.startedAt).toEqual(closed?.checkOutAt);
    expect(away?.endedAt).not.toBeNull();

    // A manual check-out is final: signing in again does not open it.
    await http()
      .post('/api/v1/attendance/check-out')
      .set('X-Requested-With', 'fetch')
      .set('Cookie', again)
      .expect(200);
    await signOut(again);
    await signIn(recruiter);
    const final = await todayRow(recruiter.id);
    expect(final?.checkOutAt).not.toBeNull();
    expect(final?.checkOutBySignOut).toBe(false);
  });

  it('keeps the day open while another session is in use', async () => {
    const boss = await createDeepa('BOSS');
    const recruiter = await createDeepa('RECRUITER', boss.id);
    const laptop = await signIn(recruiter);
    await signIn(recruiter);
    await signOut(laptop);
    expect((await todayRow(recruiter.id))?.checkOutAt).toBeNull();
  });

  it('a bad or missing cookie still signs out and closes nothing', async () => {
    await http()
      .post('/api/v1/auth/logout')
      .set('X-Requested-With', 'fetch')
      .set('Cookie', 'fa_session=not-a-token')
      .expect(204);
  });

  it('shows logged-in time and breaks per category in the month view', async () => {
    const boss = await createDeepa('BOSS');
    const recruiter = await createDeepa('RECRUITER', boss.id);
    const cookie = await sessionFor(recruiter);
    const today = indiaDay(new Date());
    await prisma.attendanceDay.deleteMany({ where: { userId: recruiter.id } });
    await prisma.attendanceDay.create({
      data: {
        userId: recruiter.id,
        day: new Date(`${today}T00:00:00.000Z`),
        checkInAt: new Date('2020-01-01T04:00:00Z'),
        checkOutAt: new Date('2020-01-01T12:00:00Z'),
        breaks: {
          create: [
            {
              startedAt: new Date('2020-01-01T07:00:00Z'),
              endedAt: new Date('2020-01-01T07:30:00Z'),
              category: 'LUNCH',
            },
            {
              startedAt: new Date('2020-01-01T09:00:00Z'),
              endedAt: new Date('2020-01-01T09:15:00Z'),
              category: 'TEA',
            },
            {
              startedAt: new Date('2020-01-01T10:00:00Z'),
              endedAt: new Date('2020-01-01T11:00:00Z'),
              auto: true,
              signedOut: true,
            },
          ],
        },
      },
    });
    const res = await http()
      .get(`/api/v1/attendance/month?month=${today.slice(0, 7)}`)
      .set('Cookie', cookie)
      .expect(200);
    const day = (res.body.days as { day: string }[]).find(
      (d) => d.day === today,
    );
    expect(day).toMatchObject({
      loggedInMinutes: 420,
      workedMinutes: 480 - 105,
      breakMinutes: { BREAK: 0, LUNCH: 30, TEA: 15 },
    });
    expect(res.body.summary).toMatchObject({
      loggedInMinutes: 420,
      breakMinutes: { BREAK: 0, LUNCH: 30, TEA: 15 },
    });
  });

  it('exports the day and the month as CSV for the Owner and Manager, under scope', async () => {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const recruiter = await createDeepa('RECRUITER', manager.id, {
      name: 'Deepa Inscope',
    });
    const otherManager = await createDeepa('MANAGER', boss.id);
    const outsider = await createDeepa('RECRUITER', otherManager.id, {
      name: 'Deepa Outsider',
    });
    const today = indiaDay(new Date());
    await prisma.attendanceDay.deleteMany({
      where: { userId: { in: [recruiter.id, outsider.id] } },
    });
    await prisma.attendanceDay.create({
      data: {
        userId: recruiter.id,
        day: new Date(`${today}T00:00:00.000Z`),
        checkInAt: new Date('2020-01-01T04:00:00Z'),
        checkOutAt: new Date('2020-01-01T12:00:00Z'),
        lateMinutes: 5,
        breaks: {
          create: [
            {
              startedAt: new Date('2020-01-01T07:00:00Z'),
              endedAt: new Date('2020-01-01T07:30:00Z'),
              category: 'LUNCH',
            },
          ],
        },
      },
    });

    const asManager = await sessionFor(manager);
    const day = await http()
      .get(`/api/v1/attendance/export/day?date=${today}`)
      .set('Cookie', asManager)
      .expect(200);
    expect(day.headers['content-type']).toMatch(/^text\/csv/);
    expect(day.headers['content-disposition']).toContain(
      `attendance-${today}.csv`,
    );
    const dayLines = day.text.replace(/^﻿/, '').trim().split('\r\n');
    expect(dayLines[0]).toBe(
      'Name,Email,Role,Date,Shift,Status,Check in,Check out,Late (minutes),Logged in (minutes),Worked (minutes),Break (minutes),Lunch (minutes),Tea (minutes),Leave,Holiday',
    );
    const row = dayLines.find((l) => l.startsWith('Deepa Inscope,'));
    expect(row).toContain(
      `,Checked out,2020-01-01 09:30,2020-01-01 17:30,5,480,450,0,30,0,`,
    );
    expect(day.text).not.toContain('Deepa Outsider');

    const month = await http()
      .get(`/api/v1/attendance/export/month?month=${today.slice(0, 7)}`)
      .set('Cookie', asManager)
      .expect(200);
    const monthLines = month.text.replace(/^﻿/, '').trim().split('\r\n');
    expect(monthLines[0]).toBe(
      'Name,Email,Role,Month,Days present,Days late,Days on leave,Open days,Half days (shortfall),Logged in (minutes),Worked (minutes),Break (minutes),Lunch (minutes),Tea (minutes),Half days (short day),Half days (total),Comp-off earned (days)',
    );
    expect(monthLines.find((l) => l.startsWith('Deepa Inscope,'))).toMatch(
      /,1,1,0,0,0,480,450,0,30,0,0,0,0$/,
    );
    expect(month.text).not.toContain('Deepa Outsider');

    // The Owner sees everyone; a TL or Recruiter cannot export.
    const asBoss = await http()
      .get(`/api/v1/attendance/export/day?date=${today}`)
      .set('Cookie', await sessionFor(boss))
      .expect(200);
    expect(asBoss.text).toContain('Deepa Outsider');
    await http()
      .get(`/api/v1/attendance/export/day?date=${today}`)
      .set('Cookie', await sessionFor(recruiter))
      .expect(403);
    await http()
      .get('/api/v1/attendance/export/day?date=2026-02-30')
      .set('Cookie', asManager)
      .expect(400);
    await http()
      .get('/api/v1/attendance/export/month?month=2026-13')
      .set('Cookie', asManager)
      .expect(400);
  });
});
