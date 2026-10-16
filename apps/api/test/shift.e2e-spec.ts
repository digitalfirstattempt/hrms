import { INestApplication } from '@nestjs/common';
import { OUTSIDE_SHIFT } from '@fa/shared';
import request from 'supertest';
import { attendanceDay } from './../src/attendance/attendance-day.js';
import { toDbDate } from './../src/common/date-only.js';
import { formatShiftTime, kolkataMinuteOfDay } from './../src/auth/shift.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { PASSWORD, bootApp, createDeepa, userIds } from './helpers.js';

/** `minute` moved by `delta` minutes, wrapped to a minute of the day. */
const wrap = (minute: number, delta: number) =>
  (((minute + delta) % 1440) + 1440) % 1440;

/** A shift around the current India time (two hours either side), so the test never races it. */
function shiftCoveringNow() {
  const now = kolkataMinuteOfDay(new Date());
  return { shiftStartMinute: wrap(now, -120), shiftEndMinute: wrap(now, 120) };
}

/** A shift that ended an hour ago and starts again in ten hours. */
function shiftNotNow() {
  const now = kolkataMinuteOfDay(new Date());
  return { shiftStartMinute: wrap(now, -600), shiftEndMinute: wrap(now, -60) };
}

describe('Shift login window (e2e, T-106)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());

  function login(email: string, password = PASSWORD) {
    return http()
      .post('/api/v1/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password });
  }

  function cookieFrom(res: request.Response) {
    const header = res.headers['set-cookie'] as unknown as string[];
    return header.find((c) => c.startsWith('fa_session='))!.split(';')[0];
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.attendanceDay.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('signs in inside the shift', async () => {
    const deepa = await createDeepa('RECRUITER', null, shiftCoveringNow());
    await login(deepa.email).expect(200);
  });

  it('refuses the right password outside the shift with a 403 that names the shift', async () => {
    const shift = shiftNotNow();
    const deepa = await createDeepa('TL', null, shift);
    const res = await login(deepa.email).expect(403);
    expect(res.body).toEqual({
      statusCode: 403,
      error: 'Forbidden',
      code: OUTSIDE_SHIFT,
      message: `You can use the app only during your shift, ${formatShiftTime(shift.shiftStartMinute)} to ${formatShiftTime(shift.shiftEndMinute)} India time.`,
    });
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('a wrong password outside the shift is the usual 401', async () => {
    const deepa = await createDeepa('RECRUITER', null, shiftNotNow());
    const res = await login(deepa.email, 'wrong-password').expect(401);
    expect(res.body.message).toBe('Email or password is incorrect.');
  });

  it('no shift means no window; the Owner is never held to one', async () => {
    const free = await createDeepa('ACCOUNTS');
    await login(free.email).expect(200);
    const owner = await createDeepa('BOSS', null, shiftNotNow());
    await login(owner.email).expect(200);
  });

  it('an open session gets 403 OUTSIDE_SHIFT when the shift ends, and works again when it starts', async () => {
    const deepa = await createDeepa('RECRUITER', null, shiftCoveringNow());
    const cookie = cookieFrom(await login(deepa.email).expect(200));

    await prisma.user.update({ where: { id: deepa.id }, data: shiftNotNow() });
    const me = await http()
      .get('/api/v1/auth/me')
      .set('Cookie', cookie)
      .expect(403);
    expect(me.body.code).toBe(OUTSIDE_SHIFT);
    const other = await http()
      .get('/api/v1/employees')
      .set('Cookie', cookie)
      .expect(403);
    expect(other.body.code).toBe(OUTSIDE_SHIFT);

    // The session was not ended, only refused: back inside the shift it works.
    await prisma.user.update({
      where: { id: deepa.id },
      data: shiftCoveringNow(),
    });
    await http().get('/api/v1/auth/me').set('Cookie', cookie).expect(200);
  });

  it('after the shift ends a person can still read today and check out, but nothing else', async () => {
    const deepa = await createDeepa('RECRUITER', null, shiftCoveringNow());
    const cookie = cookieFrom(await login(deepa.email).expect(200));

    // The shift ends with the day still open. The open row is written from the same day rule the
    // API uses, so this holds at any time of day.
    const outside = shiftNotNow();
    await prisma.user.update({ where: { id: deepa.id }, data: outside });
    const now = new Date();
    await prisma.attendanceDay.create({
      data: {
        userId: deepa.id,
        day: toDbDate(attendanceDay(outside, now)),
        checkInAt: new Date(now.getTime() - 60_000),
      },
    });

    await http().get('/api/v1/leaves').set('Cookie', cookie).expect(403);
    await http()
      .post('/api/v1/attendance/check-in')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .expect(403);

    const today = await http()
      .get('/api/v1/attendance/today')
      .set('Cookie', cookie)
      .expect(200);
    expect(today.body.status).toBe('CHECKED_IN');

    const out = await http()
      .post('/api/v1/attendance/check-out')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .expect(200);
    expect(out.body.status).toBe('CHECKED_OUT');
    expect(out.body.record.checkOutAt).toEqual(expect.any(String));

    // Still a session check: an archived person gets 401 on the open routes too.
    await prisma.user.update({
      where: { id: deepa.id },
      data: { archivedAt: new Date() },
    });
    await http()
      .get('/api/v1/attendance/today')
      .set('Cookie', cookie)
      .expect(401);
  });
});
