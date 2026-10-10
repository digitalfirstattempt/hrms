import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { OUTSIDE_SHIFT, type Role } from '@fa/shared';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { hashPassword } from './../src/auth/password.js';
import { formatShiftTime, kolkataMinuteOfDay } from './../src/auth/shift.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const PASSWORD = 'correct-horse-battery';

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
  const userIds: string[] = [];

  async function createDeepa(
    role: Role,
    shift: { shiftStartMinute: number; shiftEndMinute: number } | null,
  ) {
    const user = await prisma.user.create({
      data: {
        name: 'Deepa',
        email: `deepa+${randomUUID()}@example.test`,
        passwordHash: await hashPassword(PASSWORD),
        role,
        ...shift,
      },
      select: { id: true, email: true },
    });
    userIds.push(user.id);
    return user;
  }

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
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    // Listen on 127.0.0.1 ourselves (T-025).
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('signs in inside the shift', async () => {
    const deepa = await createDeepa('RECRUITER', shiftCoveringNow());
    await login(deepa.email).expect(200);
  });

  it('refuses the right password outside the shift with a 403 that names the shift', async () => {
    const shift = shiftNotNow();
    const deepa = await createDeepa('TL', shift);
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
    const deepa = await createDeepa('RECRUITER', shiftNotNow());
    const res = await login(deepa.email, 'wrong-password').expect(401);
    expect(res.body.message).toBe('Email or password is incorrect.');
  });

  it('no shift means no window; the Owner is never held to one', async () => {
    const free = await createDeepa('ACCOUNTS', null);
    await login(free.email).expect(200);
    const owner = await createDeepa('BOSS', shiftNotNow());
    await login(owner.email).expect(200);
  });

  it('an open session gets 403 OUTSIDE_SHIFT when the shift ends, and works again when it starts', async () => {
    const deepa = await createDeepa('RECRUITER', shiftCoveringNow());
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
});
