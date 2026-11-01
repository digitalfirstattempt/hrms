import { INestApplication } from '@nestjs/common';
import { OUTSIDE_SHIFT } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  PASSWORD,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';
import { kolkataMinuteOfDay } from './../src/auth/shift.js';

const hhmm = (minute: number) => {
  const m = ((minute % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

describe('Named shifts and bulk allocation (e2e, T-422)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const made: string[] = [];

  const http = () => request(app.getHttpServer());

  /** A unique shift name, so parallel files and reruns never collide. */
  const unique = (label: string) => `${label} ${Date.now()}-${made.length}`;

  async function create(cookie: string, body: Record<string, unknown>) {
    const res = await http()
      .post('/api/v1/shifts')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send(body);
    if (res.status === 201) made.push(res.body.id);
    return res;
  }

  const assign = (cookie: string, id: string, userIds: string[]) =>
    http()
      .post(`/api/v1/shifts/${id}/assign`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({ userIds });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.shiftChange.deleteMany({ where: { shiftId: { in: made } } });
    await prisma.shift.deleteMany({ where: { id: { in: made } } });
    await prisma.attendanceDay.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('only the Owner reads, defines and assigns shifts', async () => {
    const owner = await createDeepa('BOSS');
    const ownerCookie = await sessionFor(owner);
    const shift = await create(ownerCookie, {
      name: unique('Morning'),
      shiftStart: '09:00',
      shiftEnd: '17:00',
    }).then((r) => r.body);

    for (const role of ['MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'] as const) {
      const person = await createDeepa(role);
      const cookie = await sessionFor(person);
      await http().get('/api/v1/shifts').set('Cookie', cookie).expect(403);
      await create(cookie, {
        name: unique('X'),
        shiftStart: '09:00',
        shiftEnd: '17:00',
      }).then((r) => expect(r.status).toBe(403));
      await assign(cookie, shift.id, [person.id]).expect(403);
    }
    const list = await http()
      .get('/api/v1/shifts')
      .set('Cookie', ownerCookie)
      .expect(200);
    expect(list.body.items.some((s: { id: string }) => s.id === shift.id)).toBe(
      true,
    );
  });

  it('validates a shift: times, equal times, duplicate names', async () => {
    const cookie = await sessionFor(await createDeepa('BOSS'));
    const name = unique('Night');
    const ok = await create(cookie, {
      name,
      shiftStart: '22:00',
      shiftEnd: '06:00',
    });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ shiftStart: '22:00', shiftEnd: '06:00' });
    expect(
      (await create(cookie, { name, shiftStart: '09:00', shiftEnd: '17:00' }))
        .status,
    ).toBe(409);
    expect(
      (
        await create(cookie, {
          name: unique('Z'),
          shiftStart: '9:00',
          shiftEnd: '17:00',
        })
      ).status,
    ).toBe(400);
    const same = await create(cookie, {
      name: unique('Same'),
      shiftStart: '09:00',
      shiftEnd: '09:00',
    });
    expect(same.status).toBe(400);
    expect(same.body.message).toBe(
      "A shift can't start and end at the same time.",
    );
    const bad = await http()
      .patch(`/api/v1/shifts/${ok.body.id}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({ shiftEnd: '22:00' })
      .expect(400);
    expect(bad.body.message).toBe(
      "A shift can't start and end at the same time.",
    );
  });

  it('assigns one shift to several people at once and their check-ins use it', async () => {
    const owner = await createDeepa('BOSS');
    const cookie = await sessionFor(owner);
    const now = kolkataMinuteOfDay(new Date());
    const covering = await create(cookie, {
      name: unique('Covers now'),
      shiftStart: hhmm(now - 120),
      shiftEnd: hhmm(now + 120),
    }).then((r) => r.body);
    const notNow = await create(cookie, {
      name: unique('Not now'),
      shiftStart: hhmm(now - 600),
      shiftEnd: hhmm(now - 60),
    }).then((r) => r.body);

    const a = await createDeepa('RECRUITER');
    const b = await createDeepa('TL');
    const c = await createDeepa('ACCOUNTS');
    const res = await assign(cookie, covering.id, [a.id, b.id, c.id]).expect(
      200,
    );
    expect(res.body).toEqual({ assigned: 3 });

    const rows = await prisma.user.findMany({
      where: { id: { in: [a.id, b.id, c.id] } },
      select: { shiftStartMinute: true, shiftEndMinute: true },
    });
    for (const row of rows) {
      expect(hhmm(row.shiftStartMinute!)).toBe(covering.shiftStart);
      expect(hhmm(row.shiftEndMinute!)).toBe(covering.shiftEnd);
    }

    // Their check-ins follow the shift: inside it they sign in, and signing in checks them in.
    for (const person of [a, b, c]) {
      const login = await http()
        .post('/api/v1/auth/login')
        .set('X-Requested-With', 'fetch')
        .send({ email: person.email, password: PASSWORD })
        .expect(200);
      const session = (login.headers['set-cookie'] as unknown as string[])
        .find((x) => x.startsWith('fa_session='))!
        .split(';')[0];
      // Signing in checked them in (T-818), with the late mark from the shift just assigned.
      const today = await http()
        .get('/api/v1/attendance/today')
        .set('Cookie', session)
        .expect(200);
      expect(today.body.status).toBe('CHECKED_IN');
      expect(today.body.shiftStart).toBe(covering.shiftStart);
    }

    // One ASSIGNED row per person, with who gave it and their shift before and after.
    const first = await prisma.shiftChange.findMany({
      where: { shiftId: covering.id, action: 'ASSIGNED' },
    });
    expect(first.map((r) => r.userId).sort()).toEqual(
      [a.id, b.id, c.id].sort(),
    );
    for (const r of first) {
      expect(r.changedById).toBe(owner.id);
      expect(r.fromValue).toBeNull();
      expect(r.toValue).toEqual({
        startMinute: rows[0].shiftStartMinute,
        endMinute: rows[0].shiftEndMinute,
      });
    }

    // Re-assigning a shift that is not now locks them out: the new times apply at once.
    await assign(cookie, notNow.id, [a.id, b.id]).expect(200);
    const second = await prisma.shiftChange.findMany({
      where: { shiftId: notNow.id, action: 'ASSIGNED' },
    });
    expect(second).toHaveLength(2);
    for (const r of second) {
      expect(r.fromValue).toEqual(first[0].toValue);
    }
    // Giving someone the times they already have writes nothing more.
    await assign(cookie, notNow.id, [a.id]).expect(200);
    expect(
      await prisma.shiftChange.count({
        where: { shiftId: notNow.id, action: 'ASSIGNED' },
      }),
    ).toBe(2);
    const refused = await http()
      .post('/api/v1/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email: a.email, password: PASSWORD })
      .expect(403);
    expect(refused.body.code).toBe(OUTSIDE_SHIFT);
    // The third person kept the first shift.
    await http()
      .post('/api/v1/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email: c.email, password: PASSWORD })
      .expect(200);
  });

  it('is all or none: an unknown or archived person fails the whole assignment', async () => {
    const cookie = await sessionFor(await createDeepa('BOSS'));
    const shift = await create(cookie, {
      name: unique('Day'),
      shiftStart: '10:00',
      shiftEnd: '19:00',
    }).then((r) => r.body);
    const live = await createDeepa('RECRUITER');
    const gone = await createDeepa('RECRUITER', null, {
      archivedAt: new Date(),
    });
    await assign(cookie, shift.id, [live.id, gone.id]).expect(404);
    await assign(cookie, shift.id, [
      live.id,
      '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e',
    ]).expect(404);
    const after = await prisma.user.findUniqueOrThrow({
      where: { id: live.id },
      select: { shiftStartMinute: true },
    });
    expect(after.shiftStartMinute).toBeNull();

    await assign(cookie, shift.id, []).expect(400);
    await assign(cookie, shift.id, [live.id, live.id]).expect(400);
  });

  it('editing or archiving a shift never moves the people who were given it', async () => {
    const cookie = await sessionFor(await createDeepa('BOSS'));
    const shift = await create(cookie, {
      name: unique('Copy'),
      shiftStart: '08:00',
      shiftEnd: '16:00',
    }).then((r) => r.body);
    const person = await createDeepa('RECRUITER');
    await assign(cookie, shift.id, [person.id]).expect(200);

    await http()
      .patch(`/api/v1/shifts/${shift.id}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .send({ shiftStart: '07:00' })
      .expect(200);
    await http()
      .post(`/api/v1/shifts/${shift.id}/archive`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .expect(200);

    const row = await prisma.user.findUniqueOrThrow({
      where: { id: person.id },
      select: { shiftStartMinute: true, shiftEndMinute: true },
    });
    expect(row).toEqual({ shiftStartMinute: 480, shiftEndMinute: 960 });
    const log = await prisma.shiftChange.findMany({
      where: { shiftId: shift.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(log.map((r) => r.action)).toEqual([
      'CREATED',
      'ASSIGNED',
      'UPDATED',
      'ARCHIVED',
    ]);
    expect(log[2].fromValue).toMatchObject({ startMinute: 480 });
    expect(log[2].toValue).toMatchObject({ startMinute: 420 });
    expect(log.every((r) => r.changedById !== null)).toBe(true);
    // An archived shift can no longer be assigned or edited.
    await assign(cookie, shift.id, [person.id]).expect(404);
    await http()
      .post(`/api/v1/shifts/${shift.id}/archive`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'fetch')
      .expect(404);
  });
});
