import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { kolkataMinuteOfDay } from './../src/auth/shift.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  PASSWORD,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

const wrap = (minute: number, delta: number) =>
  (((minute + delta) % 1440) + 1440) % 1440;

/** A shift that ended an hour ago and starts again in ten hours. */
function shiftNotNow() {
  const now = kolkataMinuteOfDay(new Date());
  return { shiftStartMinute: wrap(now, -600), shiftEndMinute: wrap(now, -60) };
}

describe('Login windows (e2e, T-1635)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());
  const today = () => indiaDay(new Date());

  function login(email: string) {
    return http()
      .post('/api/v1/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password: PASSWORD });
  }

  function grant(cookie: string, body: Record<string, unknown>) {
    return http()
      .post('/api/v1/login-windows')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.loginWindow.deleteMany({
      where: {
        OR: [{ userId: { in: userIds } }, { grantedById: { in: userIds } }],
      },
    });
    await prisma.attendanceDay.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('an off-shift login is refused until the Manager approves a window, and a revoke closes it again', async () => {
    const manager = await createDeepa('MANAGER');
    const tl = await createDeepa('TL', manager.id);
    const person = await createDeepa('RECRUITER', tl.id, shiftNotNow());
    await login(person.email).expect(403);

    const managerCookie = await sessionFor(manager);
    const created = await grant(managerCookie, {
      userId: person.id,
      startDate: today(),
      endDate: today(),
      reason: 'Month-end close',
    }).expect(201);
    expect(created.body).toMatchObject({
      active: true,
      revokedAt: null,
      grantedBy: { id: manager.id },
    });

    await login(person.email).expect(200);

    await http()
      .post(`/api/v1/login-windows/${created.body.id}/revoke`)
      .set('Cookie', managerCookie)
      .set('X-Requested-With', 'fetch')
      .expect(200);
    await http()
      .post(`/api/v1/login-windows/${created.body.id}/revoke`)
      .set('Cookie', managerCookie)
      .set('X-Requested-With', 'fetch')
      .expect(409);
    await login(person.email).expect(403);
  });

  it('a window ends on its date', async () => {
    const owner = await createDeepa('BOSS');
    const person = await createDeepa('RECRUITER', null, shiftNotNow());
    await prisma.loginWindow.create({
      data: {
        userId: person.id,
        startDate: toDbDate(addDays(today(), -3)),
        endDate: toDbDate(addDays(today(), -1)),
        reason: 'Old cover',
        grantedById: owner.id,
      },
    });
    await login(person.email).expect(403);
    await prisma.loginWindow.create({
      data: {
        userId: person.id,
        startDate: toDbDate(today()),
        endDate: toDbDate(addDays(today(), 1)),
        reason: 'Cover',
        grantedById: owner.id,
      },
    });
    await login(person.email).expect(200);
  });

  it('checks the people, the dates and the role', async () => {
    const manager = await createDeepa('MANAGER');
    const other = await createDeepa('MANAGER');
    const mine = await createDeepa('RECRUITER', manager.id);
    const cookie = await sessionFor(manager);
    const ok = { startDate: today(), endDate: today(), reason: 'Cover' };

    await grant(cookie, { ...ok, userId: other.id }).expect(404);
    await grant(cookie, { ...ok, userId: manager.id }).expect(404);
    await grant(cookie, {
      ...ok,
      userId: mine.id,
      startDate: addDays(today(), -1),
    }).expect(400);
    await grant(cookie, {
      ...ok,
      userId: mine.id,
      endDate: addDays(today(), 31),
    }).expect(400);
    await grant(cookie, { ...ok, userId: mine.id, reason: ' ' }).expect(400);

    const created = await grant(cookie, { ...ok, userId: mine.id }).expect(201);
    const list = await http()
      .get(`/api/v1/login-windows?userId=${mine.id}`)
      .set('Cookie', cookie)
      .expect(200);
    expect(list.body.total).toBe(1);

    // Another Manager cannot see or revoke it; a Recruiter has no access.
    const otherCookie = await sessionFor(other);
    await http()
      .post(`/api/v1/login-windows/${created.body.id}/revoke`)
      .set('Cookie', otherCookie)
      .set('X-Requested-With', 'fetch')
      .expect(404);
    const recruiterCookie = await sessionFor(mine);
    await http()
      .get('/api/v1/login-windows')
      .set('Cookie', recruiterCookie)
      .expect(403);
  });
});
