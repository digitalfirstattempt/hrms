import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ROLES, agencyCode } from '@fa/shared';
import request from 'supertest';
import {
  base32Decode,
  base32Encode,
  codeForStep,
  generateRecoveryCode,
  generateSecret,
  normalizeRecoveryCode,
  otpauthUrl,
  stepOf,
  verifyTotp,
} from './../src/auth/mfa/totp.js';
import {
  Clock,
  FAILURE_WINDOW_MS,
  LoginThrottle,
  MAX_FAILURES_PER_EMAIL,
  MAX_TRACKED_KEYS,
  TooManyLoginAttemptsException,
} from './../src/auth/login-throttle.js';
import { isWithinShift } from './../src/auth/shift.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  PASSWORD,
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

describe('Auth: TOTP and recovery codes (e2e suite)', () => {
  it('encodes and decodes base32 and refuses text that is not base32', () => {
    const bytes = Buffer.from('Deepa-secret!');
    const text = base32Encode(bytes);
    expect(base32Decode(text).equals(bytes)).toBe(true);
    expect(base32Encode(Buffer.from([0xff]))).toHaveLength(2);
    expect(() => base32Decode('ab1!')).toThrow('Not a base32 text.');
    expect(generateSecret()).toMatch(/^[A-Z2-7]+$/);
  });

  it('checks a code against the step, its neighbours and the replay marker', () => {
    const secret = generateSecret();
    const now = new Date('2026-06-15T10:00:00Z');
    const step = stepOf(now);
    const code = codeForStep(secret, step);
    expect(code).toMatch(/^\d{6}$/);
    expect(verifyTotp(secret, code, now, null)).toBe(step);
    expect(verifyTotp(secret, code, now, step)).toBeNull();
    expect(verifyTotp(secret, code, now, step + 5)).toBeNull();
    expect(verifyTotp(secret, 'abcdef', now, null)).toBeNull();
    expect(verifyTotp(secret, '12345', now, null)).toBeNull();
    expect(verifyTotp(secret, '1234567', now, null)).toBeNull();
    expect(verifyTotp(secret, codeForStep(secret, step - 1), now, null)).toBe(
      step - 1,
    );
    expect(
      verifyTotp(secret, codeForStep(secret, step + 40), now, null),
    ).toBeNull();
    expect(otpauthUrl(secret, 'deepa@example.test', 'First Attempt')).toContain(
      'otpauth://totp/',
    );
  });

  it('writes recovery codes and reads them back in the forms people type', () => {
    const code = generateRecoveryCode();
    expect(normalizeRecoveryCode(code)).not.toBeNull();
    expect(normalizeRecoveryCode(code.toLowerCase())).toBe(
      normalizeRecoveryCode(code),
    );
    expect(normalizeRecoveryCode('')).toBeNull();
    expect(normalizeRecoveryCode('not a code!')).toBeNull();
    expect(normalizeRecoveryCode('12')).toBeNull();
  });
});

class FakeClock extends Clock {
  at = 1_000_000;
  override now(): number {
    return this.at;
  }
}

describe('Auth: throttle and shift windows (e2e suite)', () => {
  it('locks an email after its failures, counts sign-ins in flight, and frees it when the window ends', () => {
    const clock = new FakeClock();
    const throttle = new LoginThrottle(clock);
    const email = 'deepa@example.test';
    for (let i = 0; i < MAX_FAILURES_PER_EMAIL; i += 1) {
      throttle.reserve(email, '10.0.0.1').fail();
    }
    expect(() => throttle.assertAllowed(email, '10.0.0.2')).toThrow(
      TooManyLoginAttemptsException,
    );
    try {
      throttle.reserve(email, '10.0.0.2');
    } catch (error) {
      expect((error as TooManyLoginAttemptsException).retryAfterSeconds).toBe(
        900,
      );
      expect((error as TooManyLoginAttemptsException).message).toContain(
        '15 minutes',
      );
    }
    clock.at += FAILURE_WINDOW_MS - 30_000;
    try {
      throttle.assertAllowed(email, '10.0.0.2');
    } catch (error) {
      expect((error as TooManyLoginAttemptsException).message).toContain(
        '1 minute.',
      );
    }
    clock.at += 31_000;
    expect(() => throttle.assertAllowed(email, '10.0.0.2')).not.toThrow();
    const attempt = throttle.reserve(email, '10.0.0.2');
    attempt.succeed();
    attempt.fail();
    attempt.release();
    // Sign-ins still being checked count as failures to come.
    const open = Array.from({ length: MAX_FAILURES_PER_EMAIL }, (_, i) =>
      throttle.reserve('other@example.test', `10.1.0.${i}`),
    );
    expect(() => throttle.reserve('other@example.test', '10.1.1.1')).toThrow(
      TooManyLoginAttemptsException,
    );
    for (const a of open) a.release();
    expect(() =>
      throttle.reserve('other@example.test', '10.1.1.1'),
    ).not.toThrow();
    // Two in flight on one key: freeing one keeps the other counted.
    const first = throttle.reserve('pair@example.test', '10.2.0.1');
    const second = throttle.reserve('pair@example.test', '10.2.0.2');
    first.release();
    second.fail();
  });

  it('forgets expired windows and drops the oldest when it holds too many keys', () => {
    const clock = new FakeClock();
    const throttle = new LoginThrottle(clock);
    throttle.reserve('old@example.test', '10.3.0.1').fail();
    clock.at += FAILURE_WINDOW_MS + 1;
    throttle.reserve('new@example.test', '10.3.0.2').fail();
    expect(() =>
      throttle.assertAllowed('old@example.test', '10.3.0.1'),
    ).not.toThrow();
    for (let i = 0; i < MAX_TRACKED_KEYS + 5; i += 1) {
      throttle.reserve(`flood${i}@example.test`, `ip-${i}`).fail();
    }
    expect(() =>
      throttle.assertAllowed('flood0@example.test', 'ip-0'),
    ).not.toThrow();
  });

  it('tells whether a minute is inside a day shift or an overnight one', () => {
    expect(isWithinShift(600, 1080, 600)).toBe(true);
    expect(isWithinShift(600, 1080, 1079)).toBe(true);
    expect(isWithinShift(600, 1080, 1080)).toBe(false);
    expect(isWithinShift(600, 1080, 599)).toBe(false);
    expect(isWithinShift(1320, 360, 1380)).toBe(true);
    expect(isWithinShift(1320, 360, 300)).toBe(true);
    expect(isWithinShift(1320, 360, 720)).toBe(false);
    expect(isWithinShift(600, 1080, 600 + 1440)).toBe(true);
    expect(isWithinShift(600, 1080, -840)).toBe(true);
  });
});

describe('Auth: branches (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let agencyId: string;
  let otherAgencyId: string;
  let agencyNumber: number;
  let boss: TestUser;
  let worker: TestUser;

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object = {}, cookie?: string) => {
    const req = http().post(`/api/v1${path}`).set('X-Requested-With', 'fetch');
    return (cookie ? req.set('Cookie', cookie) : req).send(body);
  };
  const me = (cookie: string) =>
    http().get('/api/v1/auth/me').set('Cookie', cookie);
  const login = (email: string, password = PASSWORD, agency?: string) =>
    post('/auth/login', { email, password, ...(agency ? { agency } : {}) });

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    jwt = app.get(JwtService);
    const own = await prisma.agency.create({
      data: { name: 'Deepa Auth Staffing' },
      select: { id: true, code: true },
    });
    const other = await prisma.agency.create({
      data: { name: 'Deepa Auth Elsewhere' },
      select: { id: true },
    });
    agencyId = own.id;
    agencyNumber = own.code;
    otherAgencyId = other.id;
    boss = await createDeepa('BOSS', null, { agencyId });
    worker = await createDeepa('RECRUITER', null, { agencyId });
  });

  afterAll(async () => {
    const ids = userIds.slice();
    await prisma.mfaRecoveryCode.deleteMany({ where: { userId: { in: ids } } });
    await prisma.mfaEvent.deleteMany({
      where: { OR: [{ userId: { in: ids } }, { actorId: { in: ids } }] },
    });
    await prisma.attendanceDay.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: ids } } });
    await prisma.loginRecord.deleteMany({ where: { userId: { in: ids } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: ids }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await deleteAgencySubscriptions(prisma, [agencyId, otherAgencyId]);
    await prisma.agency.deleteMany({
      where: { id: { in: [agencyId, otherAgencyId] } },
    });
    await app.close();
  });

  it('refuses every kind of token that is not a live staff session, and sign out never fails', async () => {
    const cookie = await sessionFor(worker);
    const sid = (jwt.decode(cookie.split('=')[1]) as { sid: string }).sid;
    const make = (claims: object) => jwt.signAsync(claims);
    const row = await prisma.user.findUniqueOrThrow({
      where: { id: worker.id },
      select: { passwordChangedAt: true },
    });
    const ver = row.passwordChangedAt?.getTime();
    const claims = {
      sub: worker.id,
      sid,
      ...(ver === undefined ? {} : { ver }),
    };
    // The good token works; each damaged one is a 401.
    expect((await me(`fa_session=${await make(claims)}`)).status).toBe(200);
    const bad: [string, object][] = [
      ['no sid', { sub: worker.id, ...(ver === undefined ? {} : { ver }) }],
      ['no sub', { sid }],
      ['a typed token', { ...claims, typ: 'vendor' }],
      ['a wrong version', { ...claims, ver: 12345 }],
      [
        'an unknown session',
        { ...claims, sid: '00000000-0000-4000-8000-000000000000' },
      ],
      ['a number as id', { sub: 5, sid }],
      ['a number as session', { sub: worker.id, sid: 5 }],
    ];
    for (const [label, body] of bad) {
      const res = await me(`fa_session=${await make(body)}`);
      expect(res.status, label).toBe(401);
    }
    expect((await me('fa_session=not.a.token')).status).toBe(401);
    expect((await me('')).status).toBe(401);
    for (const body of [
      { sub: worker.id },
      { sub: worker.id, sid, typ: 'vendor' },
      { sid },
      { sub: 1, sid: 2 },
    ]) {
      const res = await post(
        '/auth/logout',
        {},
        `fa_session=${await make(body)}`,
      );
      expect(res.status).toBe(204);
    }
    expect((await post('/auth/logout', {}, 'fa_session=garbage')).status).toBe(
      204,
    );
    expect((await post('/auth/logout')).status).toBe(204);
    // None of that signed the real device out.
    expect((await me(cookie)).status).toBe(200);
    expect(
      (await prisma.userSession.findUniqueOrThrow({ where: { id: sid } }))
        .revokedAt,
    ).toBeNull();
  });

  it('signs in by agency code, refuses a wrong or malformed one, and an archived person', async () => {
    const mine = agencyCode(agencyNumber);
    const ok = await login(worker.email, PASSWORD, mine);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const elsewhere = agencyCode(agencyNumber + 100_000);
    const wrong = await login(worker.email, PASSWORD, elsewhere);
    expect(wrong.status).toBe(401);
    expect(wrong.body.message).toBe('Email or password is incorrect.');
    expect((await login(worker.email, PASSWORD, 'nonsense')).status).toBe(400);
    const gone = await createDeepa('RECRUITER', null, {
      agencyId,
      archivedAt: new Date(),
    });
    const archived = await login(gone.email);
    expect(archived.status).toBe(401);
    expect(
      await prisma.loginRecord.count({
        where: { email: worker.email, result: 'SUCCESS' },
      }),
    ).toBeGreaterThanOrEqual(1);
  });

  it('records a wrong password, and refuses a wrong current password, the same one again, and a bad new one', async () => {
    const person = await createDeepa('RECRUITER', null, { agencyId });
    const wrong = await login(person.email, 'not the password');
    expect(wrong.status).toBe(401);
    expect(
      await prisma.loginRecord.findFirst({
        where: { email: person.email, result: 'WRONG_PASSWORD' },
      }),
    ).toMatchObject({ userId: person.id });
    const cookie = await sessionFor(person);
    const change = (body: object) => post('/auth/password', body, cookie);
    const badCurrent = await change({
      currentPassword: 'nope nope nope',
      newPassword: 'another-long-password',
    });
    expect(badCurrent.status).toBe(400);
    const same = await change({
      currentPassword: PASSWORD,
      newPassword: PASSWORD,
    });
    expect(same.status).toBe(400);
    expect(
      (await change({ currentPassword: PASSWORD, newPassword: 'short' }))
        .status,
    ).toBe(400);
    expect((await change({ currentPassword: PASSWORD })).status).toBe(400);
    const fresh = await change({
      currentPassword: PASSWORD,
      newPassword: 'another-long-password',
    });
    expect(fresh.status).toBe(204);
    // The old cookie ended with the change; the response carries the fresh one for this device.
    expect((await me(cookie)).status).toBe(401);
    const header = fresh.headers['set-cookie'] as unknown as string[];
    const renewed = header
      .find((c) => c.startsWith('fa_session='))!
      .split(';')[0];
    expect((await me(renewed)).status).toBe(200);
    expect(
      (
        await prisma.user.findUniqueOrThrow({
          where: { id: person.id },
          select: { passwordChangedAt: true },
        })
      ).passwordChangedAt,
    ).not.toBeNull();
    expect((await login(person.email, 'another-long-password')).status).toBe(
      200,
    );
  });

  it('refuses setup steps out of order: enable with no setup, a wrong code, and setup after it is on', async () => {
    const person = await createDeepa('RECRUITER', null, { agencyId });
    const cookie = await sessionFor(person);
    const enable = (code: string) => post('/auth/mfa/enable', { code }, cookie);
    const early = await enable('123456');
    expect(early.status).toBe(400);
    expect(early.body.message).toBe('Start the setup first.');
    const setup = await post('/auth/mfa/setup', {}, cookie);
    expect(setup.status).toBe(200);
    const secret = setup.body.secret as string;
    expect((await enable('000000')).status).toBe(400);
    expect((await enable('abc')).status).toBe(400);
    const on = await enable(codeForStep(secret, stepOf(new Date())));
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect(on.body.recoveryCodes).toHaveLength(10);
    const again = await enable(codeForStep(secret, stepOf(new Date())));
    expect(again.status).toBe(409);
    expect((await post('/auth/mfa/setup', {}, cookie)).status).toBe(409);
  });

  it('answers a sign-in challenge with a code that is not a code, or a code for a person with no factor', async () => {
    const person = await createDeepa('RECRUITER', null, { agencyId });
    const cookie = await sessionFor(person);
    const setup = await post('/auth/mfa/setup', {}, cookie);
    const secret = setup.body.secret as string;
    await post(
      '/auth/mfa/enable',
      { code: codeForStep(secret, stepOf(new Date())) },
      cookie,
    ).expect(200);
    const first = await login(person.email);
    expect(first.status).toBe(202);
    const { challenge } = first.body as { challenge: string };
    const junk = await post('/auth/mfa/verify', { challenge, code: 'zz!!' });
    expect(junk.status).toBe(401);
    const short = await post('/auth/mfa/verify', { challenge, code: '12' });
    expect(short.status).toBe(401);
    expect(
      await prisma.loginRecord.count({
        where: { userId: person.id, result: 'WRONG_CODE' },
      }),
    ).toBe(2);
    const bogus = await post('/auth/mfa/verify', {
      challenge: 'x.y.z',
      code: '123456',
    });
    expect(bogus.status).toBe(401);
    // A session token is not a challenge.
    const asSession = cookie.split('=')[1];
    expect(
      (await post('/auth/mfa/verify', { challenge: asSession, code: '123456' }))
        .status,
    ).toBe(401);
    // Someone who turned the factor off since the challenge was issued has nothing to verify.
    await prisma.user.update({
      where: { id: person.id },
      data: { mfaEnabledAt: null },
    });
    expect(
      (
        await post('/auth/mfa/verify', {
          challenge,
          code: codeForStep(secret, stepOf(new Date())),
        })
      ).status,
    ).toBe(401);
    expect(boss.id).toBeTruthy();
  });
});
