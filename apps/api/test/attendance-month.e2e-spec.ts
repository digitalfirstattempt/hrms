import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ROLES, type Role } from '@fa/shared';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { hashPassword } from './../src/auth/password.js';
import { indiaDay } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const PASSWORD = 'correct-horse-battery';

type TestUser = { id: string; email: string; role: Role };
type Day = { day: string; status: string; onLeave: boolean };

describe('GET /attendance/month (e2e, T-421)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const userIds: string[] = [];

  async function createDeepa(
    role: Role,
    reportsToId: string | null = null,
  ): Promise<TestUser> {
    const user = await prisma.user.create({
      data: {
        name: 'Deepa',
        email: `deepa+${randomUUID()}@example.test`,
        passwordHash: await hashPassword(PASSWORD),
        role,
        reportsToId,
      },
      select: { id: true, email: true, role: true },
    });
    userIds.push(user.id);
    return user;
  }

  async function sessionFor(user: TestUser) {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email: user.email, password: PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    return header.find((c) => c.startsWith('fa_session='))!.split(';')[0];
  }

  const get = (cookie: string, path: string) =>
    request(app.getHttpServer()).get(`/api/v1${path}`).set('Cookie', cookie);

  /** Owner → Manager → TL → Recruiter, plus a second TL under the same Manager. */
  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    const otherTl = await createDeepa('TL', manager.id);
    return { boss, manager, tl, recruiter, otherTl };
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.leaveStatusChange.deleteMany({
      where: { leaveRequest: { userId: { in: userIds } } },
    });
    await prisma.leaveRequest.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.attendanceDay.deleteMany({
      where: { userId: { in: userIds } },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('shows each day and totals that match the rows (acceptance)', async () => {
    const { recruiter, tl } = await org();
    const today = indiaDay(new Date());
    const month = today.slice(0, 7);
    // Worked 8h, checked out; plus approved leave in 2030 for the boundary case below.
    await prisma.attendanceDay.create({
      data: {
        userId: recruiter.id,
        day: new Date(`${today}T00:00:00.000Z`),
        checkInAt: new Date('2020-01-01T04:00:00Z'),
        checkOutAt: new Date('2020-01-01T12:00:00Z'),
        lateMinutes: 30,
      },
    });

    const res = await get(
      await sessionFor(recruiter),
      `/attendance/month?month=${month}`,
    ).expect(200);
    expect(res.body.month).toBe(month);
    expect(res.body.person).toMatchObject({
      id: recruiter.id,
      role: 'RECRUITER',
    });
    const days = res.body.days as Day[];
    expect(days.length).toBeGreaterThanOrEqual(28);
    expect(days.length).toBeLessThanOrEqual(31);
    expect(days.find((d) => d.day === today)).toMatchObject({
      status: 'CHECKED_OUT',
      late: true,
      lateMinutes: 30,
      workedMinutes: 480,
    });
    expect(res.body.summary).toEqual({
      daysPresent: 1,
      daysLate: 1,
      daysOnLeave: 0,
      openDays: 0,
      workedMinutes: 480,
    });
    expect(days.filter((d) => d.status === 'CHECKED_OUT').length).toBe(
      res.body.summary.daysPresent,
    );

    // The recruiter's TL may read it too, by userId.
    const asTl = await get(
      await sessionFor(tl),
      `/attendance/month?month=${month}&userId=${recruiter.id}`,
    ).expect(200);
    expect(asTl.body.summary.daysPresent).toBe(1);
  });

  it('counts approved leave that crosses the month, not pending', async () => {
    const { recruiter } = await org();
    const startOf = (day: string) => new Date(`${day}T00:00:00.000Z`);
    await prisma.leaveRequest.createMany({
      data: [
        {
          userId: recruiter.id,
          startDate: startOf('2031-03-30'),
          endDate: startOf('2031-04-02'),
          reason: 'Family function',
          status: 'APPROVED',
        },
        {
          userId: recruiter.id,
          startDate: startOf('2031-04-10'),
          endDate: startOf('2031-04-11'),
          reason: 'Doctor',
          status: 'PENDING',
        },
      ],
    });
    const cookie = await sessionFor(recruiter);
    const april = await get(cookie, '/attendance/month?month=2031-04').expect(
      200,
    );
    expect(april.body.days).toHaveLength(30);
    expect(april.body.summary.daysOnLeave).toBe(2);
    expect(
      (april.body.days as Day[]).filter((d) => d.onLeave).map((d) => d.day),
    ).toEqual(['2031-04-01', '2031-04-02']);
    const march = await get(cookie, '/attendance/month?month=2031-03').expect(
      200,
    );
    expect(march.body.summary.daysOnLeave).toBe(2);
  });

  it.each(['2026-13', '2026-00', '2026-1', '26-10', '2026-10-01', ''])(
    'rejects month %j (400)',
    async (month) => {
      const { recruiter } = await org();
      await get(
        await sessionFor(recruiter),
        `/attendance/month?month=${month}`,
      ).expect(400);
    },
  );

  it('rejects a missing month and a bad userId (400)', async () => {
    const { recruiter } = await org();
    const cookie = await sessionFor(recruiter);
    await get(cookie, '/attendance/month').expect(400);
    await get(cookie, '/attendance/month?month=2026-10&userId=nope').expect(
      400,
    );
  });

  it("answers 404 for someone outside the caller's scope", async () => {
    const { tl, otherTl, recruiter } = await org();
    const cookie = await sessionFor(tl);
    await get(cookie, `/attendance/month?month=2026-10&userId=${otherTl.id}`)
      .expect(404)
      .expect((res) => {
        expect(res.body.message).toBe('This person was not found.');
      });
    // A recruiter can't read their TL either.
    await get(
      await sessionFor(recruiter),
      `/attendance/month?month=2026-10&userId=${tl.id}`,
    ).expect(404);
  });
});
