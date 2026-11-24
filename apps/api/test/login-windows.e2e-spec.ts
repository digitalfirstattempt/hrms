import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { addDays, indiaDay, toDbDate } from './../src/common/date-only.js';
import { kolkataMinuteOfDay } from './../src/auth/shift.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  PASSWORD,
  bootApp,
  createDeepa,
  leaveFields,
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
    await prisma.leaveRequest.deleteMany({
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

  it('a full day of approved leave refuses sign-in until a window is approved; half days and pending leave do not (T-2330)', async () => {
    const manager = await createDeepa('MANAGER');
    const person = await createDeepa('RECRUITER', manager.id);
    const dayRow = (status: 'APPROVED' | 'PENDING', startHalf = false) => ({
      userId: person.id,
      startDate: toDbDate(today()),
      endDate: toDbDate(today()),
      ...{ reason: 'Leave', status },
      startHalf,
    });
    const leaveBase = await leaveFields(prisma, today(), today());
    const pending = await prisma.leaveRequest.create({
      data: { ...leaveBase, ...dayRow('PENDING') },
    });
    await login(person.email).expect(200);
    await prisma.leaveRequest.delete({ where: { id: pending.id } });
    const half = await prisma.leaveRequest.create({
      data: { ...leaveBase, ...dayRow('APPROVED', true) },
    });
    await login(person.email).expect(200);
    await prisma.leaveRequest.delete({ where: { id: half.id } });
    await prisma.leaveRequest.create({
      data: { ...leaveBase, ...dayRow('APPROVED') },
    });
    expect((await login(person.email).expect(403)).body.code).toBe('ON_LEAVE');

    const created = await grant(await sessionFor(manager), {
      userId: person.id,
      startDate: today(),
      endDate: today(),
      reason: 'Month-end close',
    }).expect(201);
    await login(person.email).expect(200);
    expect(
      (
        await prisma.loginWindow.findUniqueOrThrow({
          where: { id: created.body.id },
          select: { firstUsedAt: true },
        })
      ).firstUsedAt,
    ).not.toBeNull();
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

describe('Login window audit rows (e2e, T-2044)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());
  const today = () => indiaDay(new Date());

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.loginWindow.deleteMany({
      where: {
        OR: [{ userId: { in: userIds } }, { grantedById: { in: userIds } }],
      },
    });
    await prisma.user.deleteMany({
      where: { id: { in: userIds }, reportsToId: { not: null } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('the audit centre lists the approval, the revoke and the first sign-in under a window (acceptance)', async () => {
    const owner = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', owner.id);
    const person = await createDeepa('RECRUITER', manager.id, shiftNotNow());
    const reason = `Month-end close ${randomUUID()}`;
    const managerCookie = await sessionFor(manager);
    const created = await http()
      .post('/api/v1/login-windows')
      .set('Cookie', managerCookie)
      .set('X-Requested-With', 'fetch')
      .send({
        userId: person.id,
        startDate: today(),
        endDate: today(),
        reason,
      })
      .expect(201);
    const signIn = () =>
      http()
        .post('/api/v1/auth/login')
        .set('X-Requested-With', 'fetch')
        .send({ email: person.email, password: PASSWORD });
    await signIn().expect(200);
    const used = await prisma.loginWindow.findUniqueOrThrow({
      where: { id: created.body.id },
      select: { firstUsedAt: true },
    });
    expect(used.firstUsedAt).not.toBeNull();
    // A second sign-in under the same window keeps the first one's time.
    await signIn().expect(200);
    expect(
      (
        await prisma.loginWindow.findUniqueOrThrow({
          where: { id: created.body.id },
          select: { firstUsedAt: true },
        })
      ).firstUsedAt,
    ).toEqual(used.firstUsedAt);
    await http()
      .post(`/api/v1/login-windows/${created.body.id}/revoke`)
      .set('Cookie', managerCookie)
      .set('X-Requested-With', 'fetch')
      .expect(200);

    const res = await http()
      .get(`/api/v1/audit-events?area=ACCESS&q=${encodeURIComponent(reason)}`)
      .set('Cookie', await sessionFor(owner))
      .expect(200);
    type Row = {
      action: string;
      subject: string;
      detail: string;
      actor: { id: string } | null;
    };
    const rows = res.body.items as Row[];
    const detail = `${today()} to ${today()}: ${reason}`;
    expect(rows).toHaveLength(3);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: 'Sign-in window approved',
          subject: 'Deepa',
          detail,
          actor: expect.objectContaining({ id: manager.id }),
        }),
        expect.objectContaining({
          action: 'Sign-in window revoked',
          detail,
          actor: expect.objectContaining({ id: manager.id }),
        }),
        expect.objectContaining({
          action: 'Signed in under a sign-in window',
          detail,
          actor: expect.objectContaining({ id: person.id }),
        }),
      ]),
    );
    // The default view (no area, "Changes and approvals") lists the same three rows (T-2092, D-2272),
    // while plain sign-in records stay under the area only.
    const plain = await http()
      .get(`/api/v1/audit-events?q=${encodeURIComponent(reason)}`)
      .set('Cookie', await sessionFor(owner))
      .expect(200);
    expect((plain.body.items as Row[]).map((r) => r.action).sort()).toEqual([
      'Sign-in window approved',
      'Sign-in window revoked',
      'Signed in under a sign-in window',
    ]);
    const signIns = await http()
      .get('/api/v1/audit-events?q=Sign-in%3A&pageSize=100')
      .set('Cookie', await sessionFor(owner))
      .expect(200);
    expect(signIns.body.items).toEqual([]);
  });
});
