import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { kolkataMinuteOfDay } from './../src/auth/shift.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { PASSWORD, bootApp, createDeepa, userIds } from './helpers.js';

const wrap = (minute: number, delta: number) =>
  (((minute + delta) % 1440) + 1440) % 1440;

/** T-867 (D-174, D-175): device sessions, sign-out of a device, login records. */
describe('Session and login security (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const strangers: string[] = [];

  async function signIn(email: string, agent: string, password = PASSWORD) {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Requested-With', 'fetch')
      .set('User-Agent', agent)
      .send({ email, password });
    const header = res.headers['set-cookie'] as unknown as string[] | undefined;
    const cookie = header
      ?.find((c) => c.startsWith('fa_session='))
      ?.split(';')[0];
    return { res, cookie: cookie! };
  }

  const get = (path: string, cookie: string) =>
    request(app.getHttpServer()).get(`/api/v1${path}`).set('Cookie', cookie);
  const post = (path: string, cookie: string) =>
    request(app.getHttpServer())
      .post(`/api/v1${path}`)
      .set('X-Requested-With', 'fetch')
      .set('Cookie', cookie);

  const DAY = 24 * 60 * 60 * 1000;
  let oldIds: { session: string; liveSession: string; record: string };

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    // Seeded before any sign-in: the first sign-in of this app instance runs the purge.
    const person = await createDeepa('RECRUITER');
    const base = { userId: person.id, ip: '::1', userAgent: 'Old/1.0' };
    const session = await prisma.userSession.create({
      data: {
        ...base,
        expiresAt: new Date(Date.now() + DAY),
        lastSeenAt: new Date(Date.now() - 41 * DAY),
        revokedAt: new Date(Date.now() - 40 * DAY),
      },
    });
    const liveSession = await prisma.userSession.create({
      data: {
        ...base,
        expiresAt: new Date(Date.now() + DAY),
        lastSeenAt: new Date(),
        revokedAt: new Date(Date.now() - 2 * DAY),
      },
    });
    const record = await prisma.loginRecord.create({
      data: {
        userId: person.id,
        email: person.email,
        result: 'SUCCESS',
        ip: '::1',
        userAgent: 'Old/1.0',
        createdAt: new Date(Date.now() - 100 * DAY),
      },
    });
    oldIds = {
      session: session.id,
      liveSession: liveSession.id,
      record: record.id,
    };
  });

  afterAll(async () => {
    await prisma.loginRecord.deleteMany({
      where: {
        OR: [{ userId: { in: userIds } }, { email: { in: strangers } }],
      },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('the first sign-in purges records over 90 days old and sessions that ended over 30 days ago, nothing newer', async () => {
    const deepa = await createDeepa('RECRUITER');
    await signIn(deepa.email, 'Purge/1.0');
    expect(
      await prisma.userSession.findUnique({ where: { id: oldIds.session } }),
    ).toBeNull();
    expect(
      await prisma.loginRecord.findUnique({ where: { id: oldIds.record } }),
    ).toBeNull();
    expect(
      await prisma.userSession.findUnique({
        where: { id: oldIds.liveSession },
      }),
    ).not.toBeNull();
  });

  it('lists the signed-in devices with the current one marked, newest activity first', async () => {
    const deepa = await createDeepa('RECRUITER');
    const a = await signIn(deepa.email, 'Laptop/1.0');
    const b = await signIn(deepa.email, 'Phone/2.0');

    const page = (await get('/auth/sessions', b.cookie).expect(200)).body as {
      items: { userAgent: string; current: boolean; ip: string }[];
      total: number;
    };
    expect(page.total).toBe(2);
    expect(page.items.map((i) => i.userAgent).sort()).toEqual([
      'Laptop/1.0',
      'Phone/2.0',
    ]);
    expect(page.items.find((i) => i.current)?.userAgent).toBe('Phone/2.0');
    expect(page.items[0]?.ip).toBeTruthy();
    // A page of one still reports the total.
    const small = (
      await get('/auth/sessions?page=2&pageSize=1', a.cookie).expect(200)
    ).body as { items: unknown[]; total: number };
    expect(small).toMatchObject({ total: 2 });
    expect(small.items).toHaveLength(1);
  });

  it('signing out another device ends its session at once and leaves this one', async () => {
    const deepa = await createDeepa('RECRUITER');
    const a = await signIn(deepa.email, 'Laptop/1.0');
    const b = await signIn(deepa.email, 'Phone/2.0');
    const list = (await get('/auth/sessions', b.cookie)).body as {
      items: { id: string; userAgent: string; current: boolean }[];
    };
    const laptop = list.items.find((i) => i.userAgent === 'Laptop/1.0')!;
    const phone = list.items.find((i) => i.current)!;

    await post(`/auth/sessions/${phone.id}/revoke`, b.cookie).expect(400);
    await post(`/auth/sessions/${laptop.id}/revoke`, b.cookie).expect(204);
    await get('/auth/me', a.cookie).expect(401);
    await get('/auth/me', b.cookie).expect(200);
    // Already signed out: not found.
    await post(`/auth/sessions/${laptop.id}/revoke`, b.cookie).expect(404);
    const after = (await get('/auth/sessions', b.cookie)).body as {
      total: number;
    };
    expect(after.total).toBe(1);
  });

  it("never reaches another person's device", async () => {
    const deepa = await createDeepa('RECRUITER');
    const other = await createDeepa('RECRUITER');
    const mine = await signIn(deepa.email, 'Laptop/1.0');
    const theirs = await signIn(other.email, 'Laptop/1.0');
    const row = await prisma.userSession.findFirstOrThrow({
      where: { userId: other.id },
    });
    await post(`/auth/sessions/${row.id}/revoke`, mine.cookie).expect(404);
    await get('/auth/me', theirs.cookie).expect(200);
    await post('/auth/sessions/not-a-uuid/revoke', mine.cookie).expect(400);
  });

  it('sign out everywhere else keeps only this device', async () => {
    const deepa = await createDeepa('RECRUITER');
    const a = await signIn(deepa.email, 'A');
    const b = await signIn(deepa.email, 'B');
    const c = await signIn(deepa.email, 'C');
    await post('/auth/sessions/revoke-others', b.cookie).expect(204);
    await get('/auth/me', a.cookie).expect(401);
    await get('/auth/me', c.cookie).expect(401);
    await get('/auth/me', b.cookie).expect(200);
  });

  it('logout ends the session behind the cookie, so a copied cookie stops working', async () => {
    const deepa = await createDeepa('RECRUITER');
    const a = await signIn(deepa.email, 'A');
    await post('/auth/logout', a.cookie).expect(204);
    await get('/auth/me', a.cookie).expect(401);
    const row = await prisma.userSession.findFirstOrThrow({
      where: { userId: deepa.id },
    });
    expect(row.revokedAt).not.toBeNull();
  });

  it('an expired device session is refused and not listed', async () => {
    const deepa = await createDeepa('RECRUITER');
    const a = await signIn(deepa.email, 'A');
    const b = await signIn(deepa.email, 'B');
    await prisma.userSession.updateMany({
      where: { userId: deepa.id, userAgent: 'A' },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await get('/auth/me', a.cookie).expect(401);
    const list = (await get('/auth/sessions', b.cookie)).body as {
      total: number;
    };
    expect(list.total).toBe(1);
  });

  it('changing the password signs the other devices out and keeps this one listed', async () => {
    const deepa = await createDeepa('RECRUITER');
    const a = await signIn(deepa.email, 'A');
    const b = await signIn(deepa.email, 'B');
    const res = await post('/auth/password', b.cookie)
      .send({ currentPassword: PASSWORD, newPassword: 'another-password-9' })
      .expect(204);
    const header = res.headers['set-cookie'] as unknown as string[];
    const fresh = header
      .find((c) => c.startsWith('fa_session='))!
      .split(';')[0];
    await get('/auth/me', a.cookie).expect(401);
    await get('/auth/me', b.cookie).expect(401);
    const list = (await get('/auth/sessions', fresh).expect(200)).body as {
      items: { userAgent: string; current: boolean }[];
      total: number;
    };
    expect(list.total).toBe(1);
    expect(list.items[0]).toMatchObject({ userAgent: 'B', current: true });
  });

  it('records good and wrong sign-ins for the person, newest first, filterable and paged', async () => {
    const deepa = await createDeepa('RECRUITER');
    const other = await createDeepa('RECRUITER');
    await signIn(deepa.email, 'Bad/1.0', 'wrong-password').then(({ res }) =>
      expect(res.status).toBe(401),
    );
    const ok = await signIn(deepa.email, 'Good/1.0');
    await signIn(other.email, 'Good/1.0');

    const all = (await get('/auth/login-records', ok.cookie).expect(200))
      .body as {
      items: { result: string; userAgent: string; userName: string }[];
      total: number;
    };
    expect(all.total).toBe(2);
    expect(all.items.map((i) => i.result)).toEqual([
      'SUCCESS',
      'WRONG_PASSWORD',
    ]);
    expect(all.items[1]).toMatchObject({
      userAgent: 'Bad/1.0',
      userName: 'Deepa',
    });
    const failed = (
      await get('/auth/login-records?result=WRONG_PASSWORD', ok.cookie)
    ).body as { total: number };
    expect(failed.total).toBe(1);
    await get('/auth/login-records?result=NOPE', ok.cookie).expect(400);
    const paged = (
      await get('/auth/login-records?pageSize=1&page=2', ok.cookie)
    ).body as { items: unknown[]; total: number };
    expect(paged.items).toHaveLength(1);
    expect(paged.total).toBe(2);
  });

  it('the Owner reads every attempt, an unknown email included; nobody else may', async () => {
    const owner = await createDeepa('BOSS');
    const recruiter = await createDeepa('RECRUITER');
    const stranger = `nobody-${randomUUID()}@example.com`;
    strangers.push(stranger);
    await signIn(stranger, 'Probe/1.0', 'x').then(({ res }) =>
      expect(res.status).toBe(401),
    );
    const mine = await signIn(owner.email, 'Owner/1.0');
    const rec = await signIn(recruiter.email, 'Rec/1.0');

    const body = (await get('/login-records', mine.cookie).expect(200))
      .body as {
      items: { email: string; userName: string | null; result: string }[];
    };
    const probe = body.items.find((i) => i.email === stranger);
    expect(probe).toMatchObject({ userName: null, result: 'WRONG_PASSWORD' });
    expect(body.items.some((i) => i.email === recruiter.email)).toBe(true);
    await get('/login-records', rec.cookie).expect(403);
  });

  it("a token naming another person's device session is refused", async () => {
    const deepa = await createDeepa('RECRUITER');
    const other = await createDeepa('RECRUITER');
    await signIn(deepa.email, 'A');
    await signIn(other.email, 'B');
    const theirs = await prisma.userSession.findFirstOrThrow({
      where: { userId: other.id },
    });
    const jwt = app.get(JwtService, { strict: false });
    const forged = await jwt.signAsync({ sub: deepa.id, sid: theirs.id });
    await get('/auth/me', `fa_session=${forged}`).expect(401);
    const noSid = await jwt.signAsync({ sub: deepa.id });
    await get('/auth/me', `fa_session=${noSid}`).expect(401);
  });

  it('records an outside-shift sign-in as OUTSIDE_SHIFT and opens no session', async () => {
    const now = kolkataMinuteOfDay(new Date());
    const deepa = await createDeepa('RECRUITER', null, {
      shiftStartMinute: wrap(now, -600),
      shiftEndMinute: wrap(now, -60),
    });
    const attempt = await signIn(deepa.email, 'Late/1.0');
    expect(attempt.res.status).toBe(403);
    const rows = await prisma.loginRecord.findMany({
      where: { userId: deepa.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      result: 'OUTSIDE_SHIFT',
      userAgent: 'Late/1.0',
    });
    expect(
      await prisma.userSession.count({ where: { userId: deepa.id } }),
    ).toBe(0);
  });

  it('a password change gives the kept device a full new lifetime', async () => {
    const deepa = await createDeepa('RECRUITER');
    const a = await signIn(deepa.email, 'A');
    const before = await prisma.userSession.findFirstOrThrow({
      where: { userId: deepa.id },
    });
    await prisma.userSession.update({
      where: { id: before.id },
      data: { expiresAt: new Date(Date.now() + 60_000) },
    });
    const res = await post('/auth/password', a.cookie)
      .send({ currentPassword: PASSWORD, newPassword: 'another-password-9' })
      .expect(204);
    const header = res.headers['set-cookie'] as unknown as string[];
    const fresh = header
      .find((c) => c.startsWith('fa_session='))!
      .split(';')[0];
    const after = await prisma.userSession.findUniqueOrThrow({
      where: { id: before.id },
    });
    expect(after.expiresAt.getTime() - Date.now()).toBeGreaterThan(60 * 60_000);
    await get('/auth/me', fresh).expect(200);
  });

  it('requires a session on every route', async () => {
    await request(app.getHttpServer()).get('/api/v1/auth/sessions').expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/auth/login-records')
      .expect(401);
    await request(app.getHttpServer()).get('/api/v1/login-records').expect(401);
  });
});
