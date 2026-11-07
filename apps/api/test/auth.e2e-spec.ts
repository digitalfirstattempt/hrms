import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  PASSWORD,
  bootApp,
  createDeepa,
  testPasswordHash,
  userIds,
} from './helpers.js';

/** The `fa_session=...` part of the response's Set-Cookie header, or undefined. */
function sessionCookie(res: request.Response): string | undefined {
  const header = res.headers['set-cookie'] as unknown as string[] | undefined;
  return header?.find((c) => c.startsWith('fa_session='));
}

describe('Auth (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  function login(email: string, password: string) {
    return request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password });
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('login sets an httpOnly session cookie and /auth/me returns the user', async () => {
    const deepa = await createDeepa('RECRUITER');

    const res = await login(deepa.email, PASSWORD).expect(200);
    expect(res.body).toEqual(deepa);
    const cookie = sessionCookie(res);
    expect(cookie).toBeDefined();
    expect(cookie).toMatch(/; HttpOnly/);
    expect(cookie).toMatch(/; SameSite=Lax/);
    expect(cookie).toMatch(/; Path=\//);
    expect(cookie).not.toMatch(/; Secure/);

    const token = cookie!.split(';')[0];
    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', token)
      .expect(200)
      .expect(deepa);
  });

  it('/auth/me without a cookie gets 401', () => {
    return request(app.getHttpServer()).get('/api/v1/auth/me').expect(401);
  });

  it('/auth/me with a tampered cookie gets 401', () => {
    return request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', 'fa_session=not.a.jwt')
      .expect(401);
  });

  it('login matches the email case-insensitively', async () => {
    const deepa = await createDeepa('RECRUITER');
    const res = await login(deepa.email.toUpperCase(), PASSWORD).expect(200);
    expect(res.body).toEqual(deepa);
    expect(sessionCookie(res)).toBeDefined();
  });

  it('the database rejects a mixed-case email', async () => {
    await expect(
      prisma.user.create({
        data: {
          agencyId: BOOTSTRAP_AGENCY_ID,
          name: 'Deepa',
          email: `Deepa+${randomUUID()}@example.test`,
          passwordHash: await testPasswordHash(),
          role: 'RECRUITER',
        },
      }),
    ).rejects.toThrow(/users_email_lowercase/);
  });

  it('a non-string email gets 400', () => {
    return request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email: 42, password: PASSWORD })
      .expect(400);
  });

  it('a wrong password gets 401 and no cookie', async () => {
    const deepa = await createDeepa('RECRUITER');
    const res = await login(deepa.email, 'wrong-password').expect(401);
    expect(res.body.message).toBe('Email or password is incorrect.');
    expect(sessionCookie(res)).toBeUndefined();
  });

  it('an unknown email gets the same 401', async () => {
    const res = await login(
      `nobody+${randomUUID()}@example.test`,
      PASSWORD,
    ).expect(401);
    expect(res.body.message).toBe('Email or password is incorrect.');
  });

  it('an invalid body gets 400', () => {
    return login('not-an-email', '').expect(400);
  });

  it('login without X-Requested-With gets 403', async () => {
    const deepa = await createDeepa('RECRUITER');
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: deepa.email, password: PASSWORD })
      .expect(403);
  });

  it('a session stops working once the user is archived', async () => {
    const deepa = await createDeepa('RECRUITER');
    const token = sessionCookie(
      await login(deepa.email, PASSWORD).expect(200),
    )!.split(';')[0];

    await prisma.user.update({
      where: { id: deepa.id },
      data: { archivedAt: new Date() },
    });

    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', token)
      .expect(401);
    await login(deepa.email, PASSWORD).expect(401);
  });

  // T-108. Every failed login in this file counts against the one test IP (limit 20 per app,
  // and each spec file boots its own app); this file stays well under it.
  it('5 wrong passwords lock the email: the 6th and even the right password get 429', async () => {
    const deepa = await createDeepa('RECRUITER');
    for (let i = 0; i < 5; i++) {
      await login(deepa.email, 'wrong-password').expect(401);
    }

    const locked = await login(deepa.email, 'wrong-password').expect(429);
    expect(locked.body).toEqual({
      statusCode: 429,
      error: 'Too Many Requests',
      message: 'Too many failed sign-in attempts. Try again in 15 minutes.',
    });
    const retryAfter = Number(locked.headers['retry-after']);
    expect(retryAfter).toBeGreaterThan(14 * 60);
    expect(retryAfter).toBeLessThanOrEqual(15 * 60);

    const right = await login(deepa.email.toUpperCase(), PASSWORD).expect(429);
    expect(right.headers['retry-after']).toBeDefined();
    expect(sessionCookie(right)).toBeUndefined();

    const other = await createDeepa('RECRUITER');
    await login(other.email, PASSWORD).expect(200);
  });

  describe('POST /auth/password (T-787)', () => {
    const NEW_PASSWORD = 'a-brand-new-staff-password';

    function change(cookie: string | undefined, body: object) {
      const req = request(app.getHttpServer())
        .post('/api/v1/auth/password')
        .set('X-Requested-With', 'fetch');
      return (cookie ? req.set('Cookie', cookie) : req).send(body);
    }

    async function signIn(email: string, password = PASSWORD) {
      const res = await login(email, password).expect(200);
      return sessionCookie(res)!.split(';')[0];
    }

    it('changes the password, ends every other session and keeps the caller signed in', async () => {
      const deepa = await createDeepa('RECRUITER');
      const phone = await signIn(deepa.email);
      const laptop = await signIn(deepa.email);

      const res = await change(phone, {
        currentPassword: PASSWORD,
        newPassword: NEW_PASSWORD,
      }).expect(204);
      const fresh = sessionCookie(res)!;
      expect(fresh).toMatch(/; HttpOnly/);
      const freshToken = fresh.split(';')[0];

      const me = (cookie: string) =>
        request(app.getHttpServer())
          .get('/api/v1/auth/me')
          .set('Cookie', cookie);
      // The other open session and the old cookie of the caller end.
      await me(laptop).expect(401);
      await me(phone).expect(401);
      // The cookie set by the change works, and so does a later sign-in with the new password.
      await me(freshToken).expect(200).expect(deepa);
      await login(deepa.email, PASSWORD).expect(401);
      const next = await signIn(deepa.email, NEW_PASSWORD);
      await me(next).expect(200);
      // A second change on top of the first still works and ends the one before it.
      const again = await change(freshToken, {
        currentPassword: NEW_PASSWORD,
        newPassword: 'yet-another-staff-password',
      }).expect(204);
      await me(next).expect(401);
      await me(sessionCookie(again)!.split(';')[0]).expect(200);
    });

    it('refuses a wrong current password, an unchanged one and a short one, and changes nothing', async () => {
      const deepa = await createDeepa('RECRUITER');
      const cookie = await signIn(deepa.email);

      const wrong = await change(cookie, {
        currentPassword: 'not-the-password',
        newPassword: NEW_PASSWORD,
      }).expect(400);
      expect(wrong.body.message).toBe('Your current password is incorrect.');
      expect(sessionCookie(wrong)).toBeUndefined();
      await change(cookie, {
        currentPassword: PASSWORD,
        newPassword: PASSWORD,
      }).expect(400);
      const short = await change(cookie, {
        currentPassword: PASSWORD,
        newPassword: 'short',
      }).expect(400);
      expect(short.body.fields.newPassword).toBeDefined();
      await change(cookie, { newPassword: NEW_PASSWORD }).expect(400);

      await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Cookie', cookie)
        .expect(200);
      await login(deepa.email, PASSWORD).expect(200);
    });

    it('shares the sign-in throttle: five wrong current passwords lock the email, with Retry-After', async () => {
      const deepa = await createDeepa('RECRUITER');
      const cookie = await signIn(deepa.email);
      for (let i = 0; i < 5; i += 1) {
        await change(cookie, {
          currentPassword: 'wrong-password',
          newPassword: NEW_PASSWORD,
        }).expect(400);
      }
      const locked = await change(cookie, {
        currentPassword: PASSWORD,
        newPassword: NEW_PASSWORD,
      }).expect(429);
      expect(Number(locked.headers['retry-after'])).toBeGreaterThan(14 * 60);
      expect(sessionCookie(locked)).toBeUndefined();
      // The same counter locks sign-in, and the password was not changed.
      await login(deepa.email, PASSWORD).expect(429);
    });

    it('needs a session', async () => {
      await change(undefined, {
        currentPassword: PASSWORD,
        newPassword: NEW_PASSWORD,
      }).expect(401);
    });

    it.each(['BOSS', 'MANAGER', 'TL', 'ACCOUNTS'] as const)(
      'works for a %s',
      async (role) => {
        const boss = role === 'BOSS' ? undefined : await createDeepa('BOSS');
        const deepa = await createDeepa(role, boss?.id);
        const cookie = await signIn(deepa.email);
        await change(cookie, {
          currentPassword: PASSWORD,
          newPassword: NEW_PASSWORD,
        }).expect(204);
        await login(deepa.email, NEW_PASSWORD).expect(200);
      },
    );
  });

  it('logout clears the session cookie', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('X-Requested-With', 'fetch')
      .expect(204);
    const cookie = sessionCookie(res);
    expect(cookie).toMatch(/^fa_session=;/);
    expect(cookie).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect(cookie).toMatch(/; HttpOnly/);
  });
});
