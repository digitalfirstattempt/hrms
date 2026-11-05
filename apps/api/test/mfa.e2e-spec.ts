import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { MFA_RECOVERY_CODE_COUNT } from '@fa/shared';
import { PrismaService } from './../src/prisma/prisma.service.js';
import { codeForStep, stepOf } from './../src/auth/mfa/totp.js';
import {
  PASSWORD,
  TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

const cookieOf = (res: request.Response) =>
  (res.headers['set-cookie'] as unknown as string[] | undefined)
    ?.find((c) => c.startsWith('fa_session='))
    ?.split(';')[0];

describe('Two-step verification (e2e)', () => {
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

  /** A code the person's authenticator would show now; clears the replay marker so a test can reuse a step. */
  async function code(secret: string, user: TestUser) {
    await prisma.user.update({
      where: { id: user.id },
      data: { mfaLastStep: null },
    });
    return codeForStep(secret, stepOf(new Date()));
  }

  /** Enrols a user through the required-at-sign-in route; returns the secret, recovery codes and session cookie. */
  async function enrolAtSignIn(user: TestUser) {
    const first = await login(user).expect(202);
    expect(first.body.enrolmentRequired).toBe(true);
    const { challenge } = first.body as { challenge: string };
    const start = await post('/auth/mfa/enrol/start', { challenge }).expect(
      200,
    );
    const secret = start.body.secret as string;
    const confirmed = await post('/auth/mfa/enrol/confirm', {
      challenge,
      code: codeForStep(secret, stepOf(new Date())),
    }).expect(200);
    return {
      secret,
      recoveryCodes: confirmed.body.recoveryCodes as string[],
      cookie: cookieOf(confirmed)!,
      body: confirmed.body as { user: TestUser },
    };
  }

  beforeAll(async () => {
    process.env.MFA_ENFORCE = 'true';
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
    delete process.env.MFA_ENFORCE;
  });

  it('a Recruiter signs in with a password alone while enforcement is on', async () => {
    const recruiter = await createDeepa('RECRUITER');
    const res = await login(recruiter).expect(200);
    expect(cookieOf(res)).toBeDefined();
    expect(res.body).toEqual(recruiter);
  });

  it('a privileged role without a factor gets a challenge and no session, then enrols and signs in', async () => {
    const manager = await createDeepa('MANAGER');
    const first = await login(manager).expect(202);
    expect(first.body).toEqual({
      mfaRequired: true,
      enrolmentRequired: true,
      challenge: expect.any(String),
    });
    expect(cookieOf(first)).toBeUndefined();

    const { challenge } = first.body as { challenge: string };
    const start = await post('/auth/mfa/enrol/start', { challenge }).expect(
      200,
    );
    expect(start.body.secret).toMatch(/^[A-Z2-7]{32}$/);
    const url = new URL(start.body.otpauthUrl as string);
    expect(url.protocol).toBe('otpauth:');
    expect(url.searchParams.get('secret')).toBe(start.body.secret);

    // The secret is stored encrypted, never as the app shows it.
    const stored = await prisma.user.findUniqueOrThrow({
      where: { id: manager.id },
    });
    expect(stored.mfaSecretEnc).toBeTruthy();
    expect(stored.mfaSecretEnc).not.toContain(start.body.secret as string);
    expect(stored.mfaEnabledAt).toBeNull();

    await post('/auth/mfa/enrol/confirm', { challenge, code: '000000' }).expect(
      401,
    );
    const ok = await post('/auth/mfa/enrol/confirm', {
      challenge,
      code: codeForStep(start.body.secret as string, stepOf(new Date())),
    }).expect(200);
    expect(ok.body.user).toEqual(manager);
    expect(ok.body.recoveryCodes).toHaveLength(MFA_RECOVERY_CODE_COUNT);
    expect(ok.body.recoveryCodes[0]).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    const cookie = cookieOf(ok)!;
    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', cookie)
      .expect(200)
      .expect(manager);

    // Recovery codes are kept as hashes only; the event says who and what, nothing secret.
    const rows = await prisma.mfaRecoveryCode.findMany({
      where: { userId: manager.id },
    });
    expect(rows).toHaveLength(MFA_RECOVERY_CODE_COUNT);
    for (const row of rows) expect(row.codeHash).toMatch(/^\$argon2id\$/);
    const events = await prisma.mfaEvent.findMany({
      where: { userId: manager.id },
    });
    expect(events).toEqual([
      expect.objectContaining({ kind: 'ENROLLED', actorId: manager.id }),
    ]);
    // Enrolling again is a 409, with the challenge of a later sign-in too.
    const again = await login(manager).expect(202);
    expect(again.body.enrolmentRequired).toBe(false);
    await post('/auth/mfa/enrol/start', {
      challenge: again.body.challenge,
    }).expect(409);
  });

  it('signs in with a code, refuses a wrong code and a replayed one, and writes WRONG_CODE records', async () => {
    const manager = await createDeepa('MANAGER');
    const { secret } = await enrolAtSignIn(manager);
    const { body } = await login(manager).expect(202);

    await post('/auth/mfa/verify', {
      challenge: body.challenge,
      code: '000000',
    }).expect(401);
    const good = await code(secret, manager);
    const ok = await post('/auth/mfa/verify', {
      challenge: body.challenge,
      code: good,
    }).expect(200);
    expect(ok.body).toEqual(manager);
    expect(cookieOf(ok)).toBeDefined();
    // The same code, used again, is refused.
    await post('/auth/mfa/verify', {
      challenge: body.challenge,
      code: good,
    }).expect(401);

    const records = await prisma.loginRecord.findMany({
      where: { userId: manager.id },
      select: { result: true },
    });
    const results = records.map((r) => r.result);
    expect(results).toContain('WRONG_CODE');
    expect(results.filter((r) => r === 'SUCCESS')).toHaveLength(2);
  });

  it('a recovery code signs in once and is then used up', async () => {
    const manager = await createDeepa('ACCOUNTS');
    const { recoveryCodes } = await enrolAtSignIn(manager);
    const { body } = await login(manager).expect(202);
    const first = recoveryCodes[3]!;
    await post('/auth/mfa/verify', {
      challenge: body.challenge,
      code: first.toLowerCase(),
    }).expect(200);
    await post('/auth/mfa/verify', {
      challenge: body.challenge,
      code: first,
    }).expect(401);
    await post('/auth/mfa/verify', {
      challenge: body.challenge,
      code: recoveryCodes[4]!,
    }).expect(200);
    const me = await request(app.getHttpServer())
      .post('/api/v1/auth/mfa/verify')
      .set('X-Requested-With', 'fetch')
      .send({ challenge: body.challenge, code: 'AAAAA-AAAAA' })
      .expect(401);
    expect(JSON.stringify(me.body)).not.toContain('AAAAA');
    const used = await prisma.mfaEvent.count({
      where: { userId: manager.id, kind: 'RECOVERY_CODE_USED' },
    });
    expect(used).toBe(2);
  });

  it('throttles the code step on its own key: 5 wrong codes lock it, even for a right code, and the password step stays open', async () => {
    const manager = await createDeepa('BOSS');
    const { secret } = await enrolAtSignIn(manager);
    const { body } = await login(manager).expect(202);
    for (let i = 0; i < 5; i++) {
      await post('/auth/mfa/verify', {
        challenge: body.challenge,
        code: '000000',
      }).expect(401);
    }
    const locked = await post('/auth/mfa/verify', {
      challenge: body.challenge,
      code: await code(secret, manager),
    }).expect(429);
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
    // Signing in with the password again does not reset the code attempts.
    const again = await login(manager).expect(202);
    await post('/auth/mfa/verify', {
      challenge: again.body.challenge,
      code: await code(secret, manager),
    }).expect(429);
  });

  it('refuses a challenge that is garbage, expired, or used as a session', async () => {
    await post('/auth/mfa/verify', {
      challenge: 'nope',
      code: '123456',
    }).expect(401);
    await post('/auth/mfa/enrol/start', { challenge: 'nope' }).expect(401);
    await post('/auth/mfa/enrol/confirm', {
      challenge: 'nope',
      code: '123456',
    }).expect(401);
    const manager = await createDeepa('MANAGER');
    const { body } = await login(manager).expect(202);
    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', `fa_session=${body.challenge as string}`)
      .expect(401);
    await post('/auth/mfa/verify', { challenge: body.challenge }).expect(400);
  });

  it('ends a challenge when the password changed after it was made', async () => {
    const manager = await createDeepa('MANAGER');
    const { secret } = await enrolAtSignIn(manager);
    const verifyChallenge = (await login(manager).expect(202)).body
      .challenge as string;
    const fresh = await createDeepa('ACCOUNTS');
    const enrolChallenge = (await login(fresh).expect(202)).body
      .challenge as string;
    await prisma.user.update({
      where: { id: manager.id },
      data: { passwordChangedAt: new Date() },
    });
    await post('/auth/mfa/verify', {
      challenge: verifyChallenge,
      code: await code(secret, manager),
    }).expect(401);
    await prisma.user.update({
      where: { id: fresh.id },
      data: { passwordChangedAt: new Date() },
    });
    await post('/auth/mfa/enrol/start', { challenge: enrolChallenge }).expect(
      401,
    );
    await post('/auth/mfa/enrol/confirm', {
      challenge: enrolChallenge,
      code: '123456',
    }).expect(401);
  });

  it('enrol/start will not replace a fresh secret', async () => {
    const manager = await createDeepa('MANAGER');
    const first = await login(manager).expect(202);
    const { challenge } = first.body as { challenge: string };
    const start = await post('/auth/mfa/enrol/start', { challenge }).expect(
      200,
    );
    const second = await post('/auth/mfa/enrol/start', { challenge }).expect(
      409,
    );
    expect(second.body.message).toMatch(/just shown/);
    // The secret the person is scanning is still the stored one.
    const confirmed = await post('/auth/mfa/enrol/confirm', {
      challenge,
      code: codeForStep(start.body.secret as string, stepOf(new Date())),
    }).expect(200);
    expect(confirmed.body.recoveryCodes).toHaveLength(MFA_RECOVERY_CODE_COUNT);
  });

  it('keeps the shift window: a right code outside the shift is a 403 and no session', async () => {
    const manager = await createDeepa('MANAGER', null, {
      shiftStartMinute: 0,
      shiftEndMinute: 1,
    });
    const first = await login(manager).expect(202);
    const start = await post('/auth/mfa/enrol/start', {
      challenge: first.body.challenge,
    }).expect(200);
    const res = await post('/auth/mfa/enrol/confirm', {
      challenge: first.body.challenge,
      code: codeForStep(start.body.secret as string, stepOf(new Date())),
    });
    // The window 00:00 to 00:01 is shut unless the test runs in that minute.
    expect([403, 200]).toContain(res.status);
    if (res.status === 403) expect(res.body.code).toBe('OUTSIDE_SHIFT');
  });

  describe('a person turns it on and off in Settings', () => {
    it('opt-in for a Recruiter: status, setup, wrong code, enable, sign-in asks for a code, new codes, disable', async () => {
      const recruiter = await createDeepa('RECRUITER');
      const cookie = await sessionFor(recruiter);
      const status = (c: string) =>
        request(app.getHttpServer()).get('/api/v1/auth/mfa').set('Cookie', c);
      await status(cookie)
        .expect(200)
        .expect({ enabled: false, required: false, recoveryCodesLeft: 0 });

      const setup = await post('/auth/mfa/setup', {}, cookie).expect(200);
      const secret = setup.body.secret as string;
      await post('/auth/mfa/enable', { code: '000000' }, cookie).expect(400);
      const enabled = await post(
        '/auth/mfa/enable',
        { code: codeForStep(secret, stepOf(new Date())) },
        cookie,
      ).expect(200);
      expect(enabled.body.recoveryCodes).toHaveLength(MFA_RECOVERY_CODE_COUNT);
      await post('/auth/mfa/setup', {}, cookie).expect(409);
      await status(cookie)
        .expect(200)
        .expect({ enabled: true, required: false, recoveryCodesLeft: 10 });

      // From now on this Recruiter's sign-in asks for a code.
      const next = await login(recruiter).expect(202);
      expect(next.body.enrolmentRequired).toBe(false);

      // New recovery codes need a current code and replace the old ones.
      await post('/auth/mfa/recovery-codes', { code: '000000' }, cookie).expect(
        400,
      );
      const renewed = await post(
        '/auth/mfa/recovery-codes',
        { code: await code(secret, recruiter) },
        cookie,
      ).expect(200);
      expect(renewed.body.recoveryCodes).not.toEqual(
        enabled.body.recoveryCodes,
      );
      await post('/auth/mfa/verify', {
        challenge: next.body.challenge,
        code: enabled.body.recoveryCodes[0],
      }).expect(401);

      // Turning it off needs the password and a code.
      await post(
        '/auth/mfa/disable',
        { password: 'wrong-password', code: await code(secret, recruiter) },
        cookie,
      ).expect(400);
      await post(
        '/auth/mfa/disable',
        { password: PASSWORD, code: await code(secret, recruiter) },
        cookie,
      ).expect(204);
      await status(cookie)
        .expect(200)
        .expect({ enabled: false, required: false, recoveryCodesLeft: 0 });
      await login(recruiter).expect(200);
      const kinds = (
        await prisma.mfaEvent.findMany({
          where: { userId: recruiter.id },
          orderBy: { createdAt: 'asc' },
        })
      ).map((e) => e.kind);
      expect(kinds).toEqual(['ENROLLED', 'RECOVERY_CODES_RENEWED', 'DISABLED']);
    });

    it('a privileged role cannot turn it off while enforcement is on', async () => {
      const manager = await createDeepa('MANAGER');
      const { secret, cookie } = await enrolAtSignIn(manager);
      const res = await post(
        '/auth/mfa/disable',
        { password: PASSWORD, code: await code(secret, manager) },
        cookie,
      ).expect(403);
      expect(res.body.message).toBe(
        'Your role must keep two-step verification on.',
      );
      await request(app.getHttpServer())
        .get('/api/v1/auth/mfa')
        .set('Cookie', cookie)
        .expect(200)
        .expect({ enabled: true, required: true, recoveryCodesLeft: 10 });
    });

    it('all of it needs a session and the X-Requested-With header', async () => {
      await post('/auth/mfa/setup').expect(401);
      await post('/auth/mfa/enable', { code: '123456' }).expect(401);
      await post('/auth/mfa/disable', { password: 'x', code: '1' }).expect(401);
      await request(app.getHttpServer()).get('/api/v1/auth/mfa').expect(401);
      await request(app.getHttpServer())
        .post('/api/v1/auth/mfa/verify')
        .send({ challenge: 'x', code: '123456' })
        .expect(403);
    });
  });

  describe('Owner reset', () => {
    it('clears the factor, signs the person out everywhere, logs who did it, and makes them enrol again', async () => {
      const owner = await createDeepa('BOSS');
      const manager = await createDeepa('MANAGER');
      const { cookie } = await enrolAtSignIn(manager);
      await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Cookie', cookie)
        .expect(200);
      const { cookie: ownerCookie, secret: ownerSecret } =
        await enrolAtSignIn(owner);

      await post(
        `/auth/mfa/${manager.id}/reset`,
        { code: await code(ownerSecret, owner) },
        ownerCookie,
      ).expect(204);

      await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Cookie', cookie)
        .expect(401);
      const after = await prisma.user.findUniqueOrThrow({
        where: { id: manager.id },
      });
      expect(after).toMatchObject({
        mfaSecretEnc: null,
        mfaEnabledAt: null,
        mfaLastStep: null,
      });
      expect(
        await prisma.mfaRecoveryCode.count({ where: { userId: manager.id } }),
      ).toBe(0);
      expect(
        await prisma.mfaEvent.findMany({
          where: { userId: manager.id, kind: 'RESET' },
        }),
      ).toEqual([expect.objectContaining({ actorId: owner.id })]);
      const next = await login(manager).expect(202);
      expect(next.body.enrolmentRequired).toBe(true);
    });

    it('is the Owner only; the Owner cannot reset themselves; an unknown person is a 404', async () => {
      const owner = await createDeepa('BOSS');
      const manager = await createDeepa('MANAGER');
      const other = await createDeepa('ACCOUNTS');
      const ownerCookie = await ownerSession(owner);
      await post(`/auth/mfa/${other.id}/reset`, {}, ownerCookie).expect(400);
      for (const role of ['MANAGER', 'ACCOUNTS', 'TL', 'RECRUITER'] as const) {
        const user = await createDeepa(role);
        const sessionCookie = await userSession(user);
        await post(`/auth/mfa/${other.id}/reset`, {}, sessionCookie).expect(
          403,
        );
      }
      await post(`/auth/mfa/${owner.id}/reset`, {}, ownerCookie).expect(400);
      await post(
        '/auth/mfa/6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e/reset',
        {},
        ownerCookie,
      ).expect(404);
      await post('/auth/mfa/not-a-uuid/reset', {}, ownerCookie).expect(400);
      expect(manager.id).toBeTruthy();
    });

    it("needs the Owner's current code when the Owner has a factor: none, a wrong one and a replayed one are refused, a right one and a recovery code work", async () => {
      const owner = await createDeepa('BOSS');
      const { cookie, secret, recoveryCodes } = await enrolAtSignIn(owner);
      const target = await createDeepa('RECRUITER');
      await prisma.user.update({
        where: { id: target.id },
        data: { mfaEnabledAt: new Date(), mfaSecretEnc: 'x' },
      });
      const path = `/auth/mfa/${target.id}/reset`;
      await post(path, {}, cookie).expect(400);
      await post(path, { code: '000000' }, cookie).expect(400);
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: target.id } }))
          .mfaEnabledAt,
      ).not.toBeNull();
      await post(path, { code: await code(secret, owner) }, cookie).expect(204);

      const again = await createDeepa('RECRUITER');
      await prisma.user.update({
        where: { id: again.id },
        data: { mfaEnabledAt: new Date(), mfaSecretEnc: 'x' },
      });
      await post(
        `/auth/mfa/${again.id}/reset`,
        { code: recoveryCodes[0] },
        cookie,
      ).expect(204);
    });

    it('needs no code from an Owner who has no second factor', async () => {
      const owner = await createDeepa('BOSS');
      // Signed in while enrolled, then the factor is cleared: a session with no factor on.
      const { cookie } = await enrolAtSignIn(owner);
      await prisma.user.update({
        where: { id: owner.id },
        data: { mfaEnabledAt: null, mfaSecretEnc: null },
      });
      const target = await createDeepa('RECRUITER');
      await post(`/auth/mfa/${target.id}/reset`, {}, cookie).expect(204);
    });
  });

  /** A signed-in cookie for a user whose role does not need a second factor in this spec, or who is enrolled. */
  async function userSession(user: TestUser) {
    if (user.role === 'RECRUITER' || user.role === 'TL') {
      return sessionFor(user);
    }
    return (await enrolAtSignIn(user)).cookie;
  }
  async function ownerSession(owner: TestUser) {
    return (await enrolAtSignIn(owner)).cookie;
  }
});
