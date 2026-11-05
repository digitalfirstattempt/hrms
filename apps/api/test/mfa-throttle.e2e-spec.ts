import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { codeForStep, stepOf } from './../src/auth/mfa/totp.js';
import {
  PASSWORD,
  TestUser,
  bootApp,
  createDeepa,
  userIds,
} from './helpers.js';

/**
 * The throttled routes of the second factor (T-866 review). Apart from `mfa.e2e-spec.ts`
 * because each wrong guess also counts on the client IP (20 per window), and one file's app
 * shares one IP.
 */
describe('Two-step verification throttles (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const post = (path: string, body: object = {}, cookie?: string) => {
    const req = request(app.getHttpServer())
      .post(`/api/v1${path}`)
      .set('X-Requested-With', 'fetch');
    return (cookie ? req.set('Cookie', cookie) : req).send(body);
  };
  const login = (user: TestUser) =>
    post('/auth/login', { email: user.email, password: PASSWORD });

  beforeAll(async () => {
    process.env.MFA_ENFORCE = 'true';
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
    delete process.env.MFA_ENFORCE;
  });

  it('enrol/start: refused calls inside the minute count, and the sixth is a 429 with Retry-After', async () => {
    const manager = await createDeepa('MANAGER');
    const { body } = await login(manager).expect(202);
    await post('/auth/mfa/enrol/start', { challenge: body.challenge }).expect(
      200,
    );
    for (let i = 0; i < 5; i++) {
      await post('/auth/mfa/enrol/start', {
        challenge: body.challenge,
      }).expect(409);
    }
    const locked = await post('/auth/mfa/enrol/start', {
      challenge: body.challenge,
    }).expect(429);
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('Owner reset: five wrong codes lock it, even for the right code', async () => {
    const owner = await createDeepa('BOSS');
    const first = await login(owner).expect(202);
    const start = await post('/auth/mfa/enrol/start', {
      challenge: first.body.challenge,
    }).expect(200);
    const secret = start.body.secret as string;
    const confirmed = await post('/auth/mfa/enrol/confirm', {
      challenge: first.body.challenge,
      code: codeForStep(secret, stepOf(new Date())),
    }).expect(200);
    const cookie = (confirmed.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('fa_session='))!
      .split(';')[0];
    const target = await createDeepa('RECRUITER');
    const path = `/auth/mfa/${target.id}/reset`;
    for (let i = 0; i < 5; i++) {
      await post(path, { code: '000000' }, cookie).expect(400);
    }
    await prisma.user.update({
      where: { id: owner.id },
      data: { mfaLastStep: null },
    });
    const locked = await post(
      path,
      { code: codeForStep(secret, stepOf(new Date())) },
      cookie,
    ).expect(429);
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('turning it off: parallel wrong passwords stop at the limit', async () => {
    const recruiter = await createDeepa('RECRUITER');
    const session = await post('/auth/login', {
      email: recruiter.email,
      password: PASSWORD,
    }).expect(200);
    const cookie = (session.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('fa_session='))!
      .split(';')[0];
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        post(
          '/auth/mfa/disable',
          { password: 'wrong-password', code: '123456' },
          cookie,
        ),
      ),
    );
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 400)).toHaveLength(5);
    expect(statuses.filter((s) => s === 429)).toHaveLength(5);
  });
});
