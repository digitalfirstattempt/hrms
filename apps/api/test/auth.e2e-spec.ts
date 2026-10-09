import { randomUUID } from 'node:crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { hashPassword } from './../src/auth/password.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const PASSWORD = 'correct-horse-battery';

/** The `fa_session=...` part of the response's Set-Cookie header, or undefined. */
function sessionCookie(res: request.Response): string | undefined {
  const header = res.headers['set-cookie'] as unknown as string[] | undefined;
  return header?.find((c) => c.startsWith('fa_session='));
}

describe('Auth (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const createdIds: string[] = [];

  async function createDeepa() {
    const user = await prisma.user.create({
      data: {
        name: 'Deepa',
        email: `deepa+${randomUUID()}@example.test`,
        passwordHash: await hashPassword(PASSWORD),
        role: 'RECRUITER',
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        reportsToId: true,
      },
    });
    createdIds.push(user.id);
    return user;
  }

  function login(email: string, password: string) {
    return request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email, password });
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    // Listen on 127.0.0.1 ourselves (T-025). Otherwise supertest listens on `::` port 0 per
    // request and calls 127.0.0.1; macOS can hand out a port another process holds on
    // 127.0.0.1, and that process answers instead (a stray 400).
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: createdIds } } });
    await app.close();
  });

  it('login sets an httpOnly session cookie and /auth/me returns the user', async () => {
    const deepa = await createDeepa();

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
    const deepa = await createDeepa();
    const res = await login(deepa.email.toUpperCase(), PASSWORD).expect(200);
    expect(res.body).toEqual(deepa);
    expect(sessionCookie(res)).toBeDefined();
  });

  it('the database rejects a mixed-case email', async () => {
    await expect(
      prisma.user.create({
        data: {
          name: 'Deepa',
          email: `Deepa+${randomUUID()}@example.test`,
          passwordHash: await hashPassword(PASSWORD),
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
    const deepa = await createDeepa();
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
    const deepa = await createDeepa();
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: deepa.email, password: PASSWORD })
      .expect(403);
  });

  it('a session stops working once the user is archived', async () => {
    const deepa = await createDeepa();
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
    const deepa = await createDeepa();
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

    const other = await createDeepa();
    await login(other.email, PASSWORD).expect(200);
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
