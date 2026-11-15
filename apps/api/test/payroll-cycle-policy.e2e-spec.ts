import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

const BASE = '/api/v1/payroll-cycle-policies';

describe('Payroll cycle policy (e2e, T-1636)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;
  let recruiter: TestUser;

  const call = async (
    user: TestUser,
    method: 'get' | 'post',
    path = '',
    body?: object,
  ) => {
    const req = request(app.getHttpServer())
      [method](`${BASE}${path}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch');
    return body ? req.send(body) : req;
  };

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    recruiter = await createDeepa('RECRUITER', manager.id);
  });

  afterAll(async () => {
    await prisma.payrollCyclePolicy.deleteMany({
      where: { createdById: { in: userIds } },
    });
  });

  it('only the Owner adds a version; Accounts reads; others are refused', async () => {
    const body = {
      effectiveFrom: '2040-01-01',
      cycleStartDay: 26,
      reason: 'Pay on the 5th',
    };
    expect((await call(accounts, 'post', '', body)).status).toBe(403);
    expect((await call(manager, 'post', '', body)).status).toBe(403);
    expect((await call(recruiter, 'get')).status).toBe(403);
    expect((await call(accounts, 'get')).status).toBe(200);
    const made = await call(boss, 'post', '', body);
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({
      version: 1,
      effectiveFrom: '2040-01-01',
      cycleStartDay: 26,
    });
  });

  it('refuses a past date, a bad start day, a missing reason and a repeated day', async () => {
    const ok = {
      effectiveFrom: '2040-06-01',
      cycleStartDay: 1,
      reason: 'Back',
    };
    expect(
      (await call(boss, 'post', '', { ...ok, effectiveFrom: '2020-01-01' }))
        .status,
    ).toBe(400);
    expect(
      (await call(boss, 'post', '', { ...ok, cycleStartDay: 29 })).status,
    ).toBe(400);
    expect((await call(boss, 'post', '', { ...ok, reason: ' ' })).status).toBe(
      400,
    );
    expect(
      (await call(boss, 'post', '', { ...ok, effectiveFrom: '2040-02-31' }))
        .status,
    ).toBe(400);
    expect((await call(boss, 'post', '', ok)).status).toBe(201);
    expect((await call(boss, 'post', '', ok)).status).toBe(409);
  });

  it('a cycle uses the version in force on its date; earlier cycles keep theirs', async () => {
    const before = await call(accounts, 'get', '/for-month?month=2039-12');
    expect(before.body).toMatchObject({
      version: null,
      cycleStartDay: 1,
      first: '2039-12-01',
      last: '2039-12-31',
    });
    const first = await call(accounts, 'get', '/for-month?month=2040-05');
    expect(first.body).toMatchObject({
      version: 1,
      cycleStartDay: 26,
      first: '2040-04-26',
      last: '2040-05-25',
    });
    const second = await call(accounts, 'get', '/for-month?month=2040-07');
    expect(second.body).toMatchObject({
      version: 2,
      cycleStartDay: 1,
      first: '2040-07-01',
      last: '2040-07-31',
    });
    expect((await call(accounts, 'get', '/for-month?month=bad')).status).toBe(
      400,
    );
  });

  it('looks a cycle up by its own start day, not the 1st of the month (T-1722)', async () => {
    // Version 1 starts 2040-01-01 with start day 26; version 2 starts 2040-06-01 with start day 1.
    // Cycle 2040-06 under version 1's day would start 26 May (before 2040-06-01) so version 2 (day 1, 1 Jun) applies.
    const june = await call(accounts, 'get', '/for-month?month=2040-06');
    expect(june.body).toMatchObject({
      version: 2,
      first: '2040-06-01',
      last: '2040-06-30',
    });
  });

  it('lists the history newest first, paginated', async () => {
    const res = await call(boss, 'get', '?pageSize=1');
    expect(res.status).toBe(200);
    expect(res.body.total).toBeGreaterThanOrEqual(2);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].version).toBe(2);
    expect(res.body.items[0].createdByName).toBeTruthy();
  });

  it('a change on 28 Oct is not used by the cycle that starts on 26 Oct (T-1722)', async () => {
    // Version 3 starts 2040-09-28 with start day 26. Cycle 2040-10 would start 26 Sep, before it, so version 2 (calendar month) applies.
    // The old 1st-of-month lookup (2040-10-01 is after 2040-09-28) would have picked version 3 and run 26 Sep to 25 Oct.
    const made = await call(boss, 'post', '', {
      effectiveFrom: '2040-09-28',
      cycleStartDay: 26,
      reason: 'Late change',
    });
    expect(made.status).toBe(201);
    const october = await call(accounts, 'get', '/for-month?month=2040-10');
    expect(october.body).toMatchObject({
      version: 2,
      cycleStartDay: 1,
      first: '2040-10-01',
      last: '2040-10-31',
    });
    // The next cycle starts 26 Oct, after the change: version 3.
    const november = await call(accounts, 'get', '/for-month?month=2040-11');
    expect(november.body).toMatchObject({
      version: 3,
      cycleStartDay: 26,
      first: '2040-10-26',
      last: '2040-11-25',
    });
  });

  it('a payroll run covers the cycle of the version in force and files payslips under the cycle month (T-1691)', async () => {
    // A version of start day 26 from 1 Jun 2005 makes cycle 2005-08 run 26 Jul to 25 Aug. Months before it are untouched.
    // Last test of the file: the 2040 versions above are all later than the cycle, so only this row applies to it.
    const inside = await createDeepa('RECRUITER', manager.id, {
      salaryPaise: 3_000_000,
      joiningDate: toDbDate('2005-08-20'),
    });
    const after = await createDeepa('RECRUITER', manager.id, {
      salaryPaise: 3_000_000,
      joiningDate: toDbDate('2005-08-28'),
    });
    const month = new Date('2005-08-01T00:00:00.000Z');
    await prisma.payrollCyclePolicy.create({
      data: {
        agencyId: BOOTSTRAP_AGENCY_ID,
        version: 9000,
        effectiveFrom: toDbDate('2005-06-01'),
        cycleStartDay: 26,
        reason: 'e2e cycle run',
        createdById: boss.id,
      },
    });
    const clean = async () => {
      const others = { month, userId: { notIn: userIds } };
      await prisma.payslipDeduction.deleteMany({ where: { payslip: others } });
      await prisma.payslipEarning.deleteMany({ where: { payslip: others } });
      await prisma.payslipEmployerContribution.deleteMany({
        where: { payslip: others },
      });
      await prisma.payslip.deleteMany({ where: others });
    };
    try {
      const view = await call(accounts, 'get', '/for-month?month=2005-08');
      expect(view.body).toMatchObject({
        version: 9000,
        first: '2005-07-26',
        last: '2005-08-25',
      });
      const res = await request(app.getHttpServer())
        .post('/api/v1/payslips/run')
        .set('Cookie', await sessionFor(accounts))
        .set('X-Requested-With', 'fetch')
        .send({ month: '2005-08' });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      await clean();
      expect(res.body.month).toBe('2005-08');
      // Joined 20 Aug: inside the cycle. Joined 28 Aug: after it ends on 25 Aug, so no payslip (the calendar month would pay them).
      const slips = await prisma.payslip.findMany({
        where: { userId: { in: [inside.id, after.id] }, month },
        select: { userId: true },
      });
      expect(slips.map((x) => x.userId)).toEqual([inside.id]);
    } finally {
      await clean();
      await prisma.payslip.deleteMany({
        where: { userId: { in: [inside.id, after.id] } },
      });
      await prisma.payrollCyclePolicy.deleteMany({ where: { version: 9000 } });
    }
  });
});
