import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ROLES, type PaymentFrequency, type Role } from '@fa/shared';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/app.setup.js';
import { hashPassword } from './../src/auth/password.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const PASSWORD = 'correct-horse-battery';

/**
 * A month long past, so the run can't touch real dev payslips. People created by other spec files
 * running at the same time (no joining date) are paid by it too; `run` deletes their payslips at once.
 */
const MONTH = '2001-01';
const MONTH_DATE = new Date('2001-01-01T00:00:00.000Z');
/** The void tests (T-507) run payroll for their own month, so they don't change the one above. */
const VOID_MONTH = '2001-03';
const VOID_MONTH_DATE = new Date('2001-03-01T00:00:00.000Z');

type TestUser = { id: string; email: string; role: Role };

describe('Payroll (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const userIds: string[] = [];

  async function createDeepa(
    role: Role,
    extra: {
      reportsToId?: string | null;
      salaryPaise?: number | null;
      joiningDate?: string | null;
      paymentFrequency?: PaymentFrequency;
    } = {},
  ): Promise<TestUser> {
    const user = await prisma.user.create({
      data: {
        name: 'Deepa',
        email: `deepa+${randomUUID()}@example.test`,
        passwordHash: await hashPassword(PASSWORD),
        role,
        reportsToId: extra.reportsToId ?? null,
        salaryPaise: extra.salaryPaise ?? null,
        joiningDate: extra.joiningDate
          ? new Date(`${extra.joiningDate}T00:00:00.000Z`)
          : null,
        paymentFrequency: extra.paymentFrequency ?? 'MONTHLY',
      },
      select: { id: true, email: true, role: true },
    });
    userIds.push(user.id);
    return user;
  }

  const sessions = new Map<string, string>();
  /** Signs in as this user once and returns the `fa_session=...` cookie. */
  async function sessionFor(user: TestUser) {
    const known = sessions.get(user.id);
    if (known) return known;
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Requested-With', 'fetch')
      .send({ email: user.email, password: PASSWORD })
      .expect(200);
    const header = res.headers['set-cookie'] as unknown as string[];
    const cookie = header
      .find((c) => c.startsWith('fa_session='))!
      .split(';')[0];
    sessions.set(user.id, cookie);
    return cookie;
  }

  const http = () => request(app.getHttpServer());

  async function run(user: TestUser, body: object = { month: MONTH }) {
    const res = await http()
      .post('/api/v1/payslips/run')
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send(body);
    // Payslips the run wrote for other spec files' people go at once, so their cleanup isn't blocked.
    await prisma.payslip.deleteMany({
      where: {
        month: { in: [MONTH_DATE, VOID_MONTH_DATE] },
        userId: { notIn: userIds },
      },
    });
    return res;
  }

  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;
  let recruiter: TestUser;
  let unsalaried: TestUser;
  let weekly: TestUser;
  let notJoined: TestUser;
  let payslipId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);

    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', { reportsToId: boss.id });
    accounts = await createDeepa('ACCOUNTS', { reportsToId: manager.id });
    recruiter = await createDeepa('RECRUITER', {
      reportsToId: manager.id,
      salaryPaise: 3_512_345,
      joiningDate: '2000-06-01',
    });
    unsalaried = await createDeepa('RECRUITER', {
      reportsToId: manager.id,
      joiningDate: '2000-06-01',
    });
    weekly = await createDeepa('RECRUITER', {
      reportsToId: manager.id,
      salaryPaise: 500_000,
      joiningDate: '2000-06-01',
      paymentFrequency: 'WEEKLY',
    });
    notJoined = await createDeepa('RECRUITER', {
      reportsToId: manager.id,
      salaryPaise: 500_000,
      joiningDate: '2001-02-01',
    });

    const res = await run(accounts);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const slip = await prisma.payslip.findFirst({
      where: { userId: recruiter.id, month: MONTH_DATE },
      select: { id: true },
    });
    payslipId = slip!.id;
  });

  afterAll(async () => {
    await prisma.payslipVoid.deleteMany({
      where: { voidedById: { in: userIds } },
    });
    await prisma.payslip.deleteMany({
      where: {
        OR: [{ userId: { in: userIds } }, { generatedById: { in: userIds } }],
      },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  describe('POST /payslips/run', () => {
    it('paid the salaried monthly recruiter, and nobody weekly, unsalaried or not yet joined', async () => {
      const slips = await prisma.payslip.findMany({
        where: { userId: { in: userIds } },
        select: { userId: true, grossPaise: true, generatedById: true },
      });
      expect(slips).toEqual([
        {
          userId: recruiter.id,
          grossPaise: 3_512_345,
          generatedById: accounts.id,
        },
      ]);
      for (const id of [unsalaried.id, weekly.id, notJoined.id]) {
        expect(slips.some((s) => s.userId === id)).toBe(false);
      }
    });

    it('running again adds nothing for people already paid (200)', async () => {
      const res = await run(boss);
      expect(res.status).toBe(200);
      expect(res.body.month).toBe(MONTH);
      expect(res.body.alreadyGenerated).toBeGreaterThanOrEqual(1);
      // The unsalaried recruiter is counted (others' people may be too).
      expect(res.body.missingSalary).toBeGreaterThanOrEqual(1);
      expect(
        await prisma.payslip.count({ where: { userId: recruiter.id } }),
      ).toBe(1);
    });

    it.each([
      [{ month: '2001-13' }],
      [{ month: '2001-1' }],
      [{}],
      [{ month: MONTH, extra: true }],
    ])('rejects a bad body %j (400)', async (body) => {
      const res = await run(accounts, body);
      expect(res.status).toBe(400);
    });

    it("rejects a month that hasn't started (400)", async () => {
      const res = await run(accounts, { month: '2999-01' });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        "You can't run payroll for a month that hasn't started.",
      );
    });

    it.each<[string, () => TestUser]>([
      ['Manager', () => manager],
      ['Recruiter', () => recruiter],
    ])('refuses a %s (403)', async (_, who) => {
      const res = await run(who());
      expect(res.status).toBe(403);
    });
  });

  describe('GET /payslips', () => {
    it('Accounts lists the month with the employee and the total (200)', async () => {
      const emailPart = recruiter.email.slice(6, 42);
      const res = await http()
        .get('/api/v1/payslips')
        .query({ month: MONTH, q: emailPart })
        .set('Cookie', await sessionFor(accounts))
        .expect(200);
      expect(res.body).toMatchObject({
        total: 1,
        page: 1,
        totalGrossPaise: 3_512_345,
      });
      expect(res.body.items[0]).toMatchObject({
        id: payslipId,
        month: MONTH,
        grossPaise: 3_512_345,
        employee: {
          id: recruiter.id,
          role: 'RECRUITER',
          joiningDate: '2000-06-01',
          paymentFrequency: 'MONTHLY',
        },
        generatedBy: { id: accounts.id, role: 'ACCOUNTS' },
      });
    });

    it('rejects a bad month filter (400)', async () => {
      await http()
        .get('/api/v1/payslips')
        .query({ month: 'October' })
        .set('Cookie', await sessionFor(accounts))
        .expect(400);
    });

    it.each<[string, () => TestUser]>([
      ['Manager', () => manager],
      ['Recruiter', () => recruiter],
    ])('refuses a %s, even for their own payslip (403)', async (_, who) => {
      await http()
        .get('/api/v1/payslips')
        .set('Cookie', await sessionFor(who()))
        .expect(403);
    });
  });

  describe('GET /payslips/:id', () => {
    it('the Owner reads a payslip (200)', async () => {
      const res = await http()
        .get(`/api/v1/payslips/${payslipId}`)
        .set('Cookie', await sessionFor(boss))
        .expect(200);
      expect(res.body.employee.id).toBe(recruiter.id);
    });

    it('is 404 for an unknown id and 400 for a bad one', async () => {
      const cookie = await sessionFor(boss);
      await http()
        .get(`/api/v1/payslips/${randomUUID()}`)
        .set('Cookie', cookie)
        .expect(404);
      await http()
        .get('/api/v1/payslips/not-a-uuid')
        .set('Cookie', cookie)
        .expect(400);
    });
  });

  describe('GET /payslips/:id/pdf', () => {
    it('downloads the payslip as a PDF attachment (200)', async () => {
      const res = await http()
        .get(`/api/v1/payslips/${payslipId}/pdf`)
        .set('Cookie', await sessionFor(accounts))
        // A binary body arrives as a Buffer.
        .responseType('blob')
        .expect(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-disposition']).toMatch(
        /^attachment; filename="payslip-PAY-\d{4,}-2001-01\.pdf"/,
      );
      const body = res.body as Buffer;
      expect(Number(res.headers['content-length'])).toBe(body.length);
      const text = body.toString('latin1');
      expect(text.startsWith('%PDF-1.4')).toBe(true);
      expect(text).toContain('(Payslip for January 2001)');
      expect(text).toContain('(INR 35,123.45)');
    });

    it('refuses the employee themselves (403) and is 404 for an unknown payslip', async () => {
      await http()
        .get(`/api/v1/payslips/${payslipId}/pdf`)
        .set('Cookie', await sessionFor(recruiter))
        .expect(403);
      await http()
        .get(`/api/v1/payslips/${randomUUID()}/pdf`)
        .set('Cookie', await sessionFor(accounts))
        .expect(404);
    });
  });

  describe('POST /payslips/:id/void', () => {
    const REASON = 'Salary was raised before the run.';
    const voidSlip = async (user: TestUser, id: string, body: object) =>
      http()
        .post(`/api/v1/payslips/${id}/void`)
        .set('Cookie', await sessionFor(user))
        .set('X-Requested-With', 'fetch')
        .send(body);

    it('a voided payslip is hidden and the next run writes a new one with the current salary', async () => {
      const deepa = await createDeepa('RECRUITER', {
        reportsToId: manager.id,
        salaryPaise: 2_000_000,
        joiningDate: '2000-06-01',
      });
      expect((await run(accounts, { month: VOID_MONTH })).status).toBe(200);
      const wrong = await prisma.payslip.findFirstOrThrow({
        where: { userId: deepa.id, month: VOID_MONTH_DATE },
        select: { id: true, code: true },
      });

      const voided = await voidSlip(accounts, wrong.id, {
        reason: ` ${REASON} `,
      });
      expect(voided.status, JSON.stringify(voided.body)).toBe(200);
      expect(voided.body).toMatchObject({
        code: wrong.code,
        month: VOID_MONTH,
        grossPaise: 2_000_000,
        reason: REASON,
        voidedBy: { id: accounts.id, role: 'ACCOUNTS' },
      });

      // Hidden from the list, the detail and the PDF.
      const cookie = await sessionFor(accounts);
      const list = await http()
        .get('/api/v1/payslips')
        .query({ month: VOID_MONTH, q: deepa.email.slice(6, 42) })
        .set('Cookie', cookie)
        .expect(200);
      expect(list.body).toMatchObject({ total: 0, totalGrossPaise: 0 });
      await http()
        .get(`/api/v1/payslips/${wrong.id}`)
        .set('Cookie', cookie)
        .expect(404);
      await http()
        .get(`/api/v1/payslips/${wrong.id}/pdf`)
        .set('Cookie', cookie)
        .expect(404);

      // Voiding it again is a conflict.
      const again = await voidSlip(boss, wrong.id, { reason: REASON });
      expect(again.status).toBe(409);
      expect(again.body.message).toBe('This payslip is already void.');

      // The salary is corrected, and the next run re-issues the payslip from it.
      await prisma.user.update({
        where: { id: deepa.id },
        data: { salaryPaise: 2_500_000 },
      });
      const rerun = await run(boss, { month: VOID_MONTH });
      expect(rerun.status).toBe(200);
      expect(rerun.body.created).toBeGreaterThanOrEqual(1);

      const reissued = await http()
        .get('/api/v1/payslips')
        .query({ month: VOID_MONTH, q: deepa.email.slice(6, 42) })
        .set('Cookie', cookie)
        .expect(200);
      expect(reissued.body.total).toBe(1);
      expect(reissued.body.items[0]).toMatchObject({
        grossPaise: 2_500_000,
        generatedBy: { id: boss.id },
        replaces: {
          code: wrong.code,
          grossPaise: 2_000_000,
          reason: REASON,
          voidedBy: { id: accounts.id },
        },
      });
      expect(reissued.body.items[0].id).not.toBe(wrong.id);

      // The audit row: who, when, from (the voided payslip), to (its replacement).
      const audit = await prisma.payslipVoid.findUniqueOrThrow({
        where: { payslipId: wrong.id },
        select: { voidedById: true, replacementId: true, createdAt: true },
      });
      expect(audit).toMatchObject({
        voidedById: accounts.id,
        replacementId: reissued.body.items[0].id,
      });
      const archived = await prisma.payslip.findUniqueOrThrow({
        where: { id: wrong.id },
        select: { archivedAt: true },
      });
      expect(archived.archivedAt).toEqual(audit.createdAt);
    });

    it.each([
      [{}],
      [{ reason: '   ' }],
      [{ reason: 'x'.repeat(501) }],
      [{ reason: REASON, extra: 1 }],
    ])('rejects a bad body %j (400)', async (body) => {
      const res = await voidSlip(accounts, payslipId, body);
      expect(res.status).toBe(400);
    });

    it('is 404 for an unknown payslip and 400 for a bad id', async () => {
      expect(
        (await voidSlip(boss, randomUUID(), { reason: REASON })).status,
      ).toBe(404);
      expect(
        (await voidSlip(boss, 'not-a-uuid', { reason: REASON })).status,
      ).toBe(400);
    });

    it.each<[string, () => TestUser]>([
      ['Manager', () => manager],
      ['Recruiter', () => recruiter],
    ])('refuses a %s (403) and leaves the payslip in force', async (_, who) => {
      const res = await voidSlip(who(), payslipId, { reason: REASON });
      expect(res.status).toBe(403);
      const slip = await prisma.payslip.findUniqueOrThrow({
        where: { id: payslipId },
        select: { archivedAt: true },
      });
      expect(slip.archivedAt).toBeNull();
    });
  });
});
