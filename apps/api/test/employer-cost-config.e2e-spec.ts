import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { toDbDate } from './../src/common/date-only.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

/** Months long past and used by no other spec (T-900, D-357): March, April and May 2010. */
const MARCH = '2010-03';
const APRIL = '2010-04';
const MAY = '2010-05';
const MONTHS = [MARCH, APRIL, MAY].map(
  (m) => new Date(`${m}-01T00:00:00.000Z`),
);
const BASE = '/api/v1/employer-contribution-components';

describe('Employer cost configuration (e2e, T-900)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;
  let recruiter: TestUser;
  let fullTime: TestUser;
  let intern: TestUser;
  let weeklyPerson: TestUser;

  const http = () => request(app.getHttpServer());
  const call = async (
    user: TestUser,
    method: 'get' | 'post' | 'patch',
    path = '',
    body?: object,
    query?: object,
  ) => {
    const req = http()
      [method](`${BASE}${path}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch');
    if (query) req.query(query);
    return body ? req.send(body) : req;
  };
  /** The monthly run pays every salaried person in the shared database; the others' payslips go at once so their cleanup is not blocked. */
  const run = async (month: string) => {
    const res = await http()
      .post('/api/v1/payslips/run')
      .set('Cookie', await sessionFor(accounts))
      .set('X-Requested-With', 'fetch')
      .send({ month });
    const others = { month: { in: MONTHS }, userId: { notIn: userIds } };
    await prisma.payslipDeduction.deleteMany({ where: { payslip: others } });
    await prisma.payslipEarning.deleteMany({ where: { payslip: others } });
    await prisma.payslipEmployerContribution.deleteMany({
      where: { payslip: others },
    });
    await prisma.payslip.deleteMany({ where: others });
    return res;
  };
  const slipOf = (user: TestUser, month: string) =>
    prisma.payslip.findFirst({
      where: { userId: user.id, month: new Date(`${month}-01T00:00:00.000Z`) },
      select: {
        employerContributionsPaise: true,
        employerContributions: {
          select: { name: true, value: true, amountPaise: true },
          orderBy: { name: 'asc' },
        },
      },
    });

  const PF = {
    name: 'T900 Employer PF',
    category: 'EMPLOYER_PF',
    kind: 'PERCENT_OF_GROSS',
    value: 1200,
    wageCeilingPaise: 1_500_000,
    ceilingRule: 'CAP_BASE',
    rounding: 'RUPEE_NEAREST',
    effectiveFrom: '2010-03-01',
  };
  const ESIC = {
    name: 'T900 Employer ESIC',
    category: 'EMPLOYER_ESIC',
    kind: 'PERCENT_OF_GROSS',
    value: 325,
    wageCeilingPaise: 2_100_000,
    ceilingRule: 'EXEMPT_ABOVE',
    rounding: 'RUPEE_UP',
    effectiveFrom: '2010-03-01',
  };

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    recruiter = await createDeepa('RECRUITER', manager.id);
    // Wage 40,000.00: over the ESIC ceiling, over the PF ceiling.
    fullTime = await createDeepa('RECRUITER', manager.id, {
      salaryPaise: 4_000_000,
      joiningDate: toDbDate('2000-06-01'),
    });
    // Wage 18,000.50: under the ESIC ceiling, over the PF ceiling.
    intern = await createDeepa('RECRUITER', manager.id, {
      salaryPaise: 1_800_050,
      employeeType: 'INTERN',
      joiningDate: toDbDate('2000-06-01'),
    });
    weeklyPerson = await createDeepa('RECRUITER', manager.id, {
      salaryPaise: 400_000,
      paymentFrequency: 'WEEKLY',
      joiningDate: toDbDate('2000-06-01'),
    });
  });

  afterAll(async () => {
    const mine = {
      OR: [{ userId: { in: userIds } }, { generatedById: { in: userIds } }],
    };
    await prisma.payslipEmployerContribution.deleteMany({
      where: { payslip: mine },
    });
    await prisma.payslip.deleteMany({ where: mine });
    await prisma.employerContributionComponentChange.deleteMany({
      where: { changedById: { in: userIds } },
    });
    await prisma.employerContributionComponent.deleteMany({
      where: { createdById: { in: userIds } },
    });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('the Owner and Accounts read, only the Owner writes, nobody else gets in', async () => {
    const id = '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e';
    for (const user of [boss, accounts]) {
      expect((await call(user, 'get')).status).toBe(200);
      expect((await call(user, 'get', '/changes')).status).toBe(200);
    }
    for (const user of [manager, recruiter]) {
      expect((await call(user, 'get')).status).toBe(403);
      expect(
        (
          await call(user, 'get', '/preview', undefined, {
            userId: id,
            month: MARCH,
          })
        ).status,
      ).toBe(403);
    }
    for (const user of [manager, accounts, recruiter]) {
      expect((await call(user, 'post', '', PF)).status).toBe(403);
      expect((await call(user, 'patch', `/${id}`, { value: 5 })).status).toBe(
        403,
      );
      expect(
        (
          await call(user, 'post', `/${id}/versions`, {
            effectiveFrom: '2011-01-01',
          })
        ).status,
      ).toBe(403);
      expect((await call(user, 'post', `/${id}/archive`)).status).toBe(403);
    }
  });

  it('validates the new fields (400)', async () => {
    const bad = (over: object) =>
      call(boss, 'post', '', { ...PF, name: 'T900 bad', ...over });
    expect((await bad({ category: 'TAX' })).status).toBe(400);
    expect((await bad({ rounding: 'UP' })).status).toBe(400);
    expect((await bad({ ceilingRule: 'NONE' })).status).toBe(400);
    expect((await bad({ wageCeilingPaise: 0 })).status).toBe(400);
    expect((await bad({ appliesToEmployeeTypes: ['CONTRACTOR'] })).status).toBe(
      400,
    );
    expect((await bad({ effectiveFrom: '01/03/2010' })).status).toBe(400);
    expect((await bad({ effectiveFrom: '2010-02-30' })).status).toBe(400);
    expect((await bad({ effectiveTo: '2010-02-28' })).status).toBe(400);
    expect(
      (
        await bad({
          kind: 'FLAT_PAISE',
          value: 100,
          capPaise: undefined,
          ceilingRule: 'CAP_BASE',
        })
      ).status,
    ).toBe(400);
  });

  it('works PF and ESIC from their ceilings, previews the same numbers as the run, and a payslip keeps the version it used', async () => {
    const pf = await call(boss, 'post', '', PF);
    expect(pf.status, JSON.stringify(pf.body)).toBe(201);
    expect(pf.body).toMatchObject({
      effectiveFrom: '2010-03-01',
      effectiveTo: null,
      inUse: false,
    });
    const esic = await call(boss, 'post', '', ESIC);
    expect(esic.status, JSON.stringify(esic.body)).toBe(201);
    // Two versions of one name may not share a day (409).
    expect(
      (await call(boss, 'post', '', { ...PF, effectiveFrom: '2010-05-01' }))
        .status,
    ).toBe(409);

    // Preview, Accounts reading: 12% of 15,000.00 = 1,800.00; ESIC nothing over its 21,000.00 ceiling.
    const full = await call(accounts, 'get', '/preview', undefined, {
      userId: fullTime.id,
      month: MARCH,
    });
    expect(full.status, JSON.stringify(full.body)).toBe(200);
    expect(full.body.grossPaise).toBe(4_000_000);
    expect(full.body.lines).toContainEqual(
      expect.objectContaining({
        name: PF.name,
        basePaise: 1_500_000,
        amountPaise: 180_000,
        skipped: null,
      }),
    );
    expect(full.body.lines).toContainEqual(
      expect.objectContaining({
        name: ESIC.name,
        amountPaise: 0,
        skipped: 'ABOVE_CEILING',
      }),
    );
    // 18,000.50: PF on 15,000.00 again; ESIC 3.25% = 585.01625 -> up to 586.00.
    const small = await call(boss, 'get', '/preview', undefined, {
      userId: intern.id,
      month: MARCH,
    });
    expect(small.body.lines).toContainEqual(
      expect.objectContaining({ name: PF.name, amountPaise: 180_000 }),
    );
    expect(small.body.lines).toContainEqual(
      expect.objectContaining({ name: ESIC.name, amountPaise: 58_600 }),
    );

    const ran = await run(MARCH);
    expect(ran.status, JSON.stringify(ran.body)).toBe(200);
    const slip = await slipOf(intern, MARCH);
    expect(slip?.employerContributions).toEqual(
      expect.arrayContaining([
        { name: PF.name, value: 1200, amountPaise: 180_000 },
        { name: ESIC.name, value: 325, amountPaise: 58_600 },
      ]),
    );
    expect(
      (await slipOf(fullTime, MARCH))?.employerContributions.map((l) => l.name),
    ).not.toContain(ESIC.name);

    // The version a payslip used is fixed (409); the Owner adds one from April instead.
    expect(
      (await call(boss, 'patch', `/${pf.body.id}`, { value: 1100 })).status,
    ).toBe(409);
    const next = await call(boss, 'post', `/${pf.body.id}/versions`, {
      effectiveFrom: '2010-04-01',
      value: 1100,
    });
    expect(next.status, JSON.stringify(next.body)).toBe(201);
    expect(next.body).toMatchObject({
      name: PF.name,
      value: 1100,
      effectiveFrom: '2010-04-01',
      effectiveTo: null,
      wageCeilingPaise: 1_500_000,
    });
    const old = await prisma.employerContributionComponent.findUniqueOrThrow({
      where: { id: pf.body.id as string },
    });
    expect(old.effectiveTo?.toISOString().slice(0, 10)).toBe('2010-03-31');
    // A version that already ends is not followed again (409).
    expect(
      (
        await call(boss, 'post', `/${pf.body.id}/versions`, {
          effectiveFrom: '2010-05-01',
        })
      ).status,
    ).toBe(409);

    // April reads the new version; March's payslip is untouched.
    expect((await run(APRIL)).status).toBe(200);
    expect((await slipOf(intern, APRIL))?.employerContributions).toContainEqual(
      { name: PF.name, value: 1100, amountPaise: 165_000 },
    );
    expect(await slipOf(intern, MARCH)).toEqual(slip);
    // The preview for March still names the old version.
    const march = await call(boss, 'get', '/preview', undefined, {
      userId: intern.id,
      month: MARCH,
    });
    expect(march.body.lines).toContainEqual(
      expect.objectContaining({
        name: PF.name,
        amountPaise: 180_000,
        effectiveFrom: '2010-03-01',
      }),
    );

    // Audit: created, ended (UPDATED) and the new version (REVISED), newest first through the log.
    const log = await prisma.employerContributionComponentChange.findMany({
      where: {
        componentId: { in: [pf.body.id as string, next.body.id as string] },
      },
      orderBy: { createdAt: 'asc' },
      select: { action: true },
    });
    expect(log.map((c) => c.action)).toEqual(['CREATED', 'UPDATED', 'REVISED']);
    const changes = await call(accounts, 'get', '/changes');
    expect(changes.body.items[0]).toMatchObject({
      action: 'REVISED',
      to: { effectiveFrom: '2010-04-01', value: 1100 },
    });
  });

  it('applies only to the employee types listed, and a version ended by its end day drops out of the run', async () => {
    const cover = await call(boss, 'post', '', {
      name: 'T900 Intern insurance',
      category: 'INSURANCE',
      kind: 'FLAT_PAISE',
      value: 25_000,
      appliesToEmployeeTypes: ['INTERN'],
      effectiveFrom: '2010-05-01',
      effectiveTo: '2010-05-31',
    });
    expect(cover.status, JSON.stringify(cover.body)).toBe(201);
    const forFull = await call(boss, 'get', '/preview', undefined, {
      userId: fullTime.id,
      month: MAY,
    });
    expect(forFull.body.lines).toContainEqual(
      expect.objectContaining({
        name: 'T900 Intern insurance',
        skipped: 'EMPLOYEE_TYPE',
        amountPaise: 0,
      }),
    );
    const forIntern = await call(boss, 'get', '/preview', undefined, {
      userId: intern.id,
      month: MAY,
    });
    expect(forIntern.body.lines).toContainEqual(
      expect.objectContaining({
        name: 'T900 Intern insurance',
        amountPaise: 25_000,
      }),
    );
    // In June it has ended: not in force, so not listed at all.
    const june = await call(boss, 'get', '/preview', undefined, {
      userId: intern.id,
      month: '2010-06',
    });
    expect(june.body.lines.map((l: { name: string }) => l.name)).not.toContain(
      'T900 Intern insurance',
    );
    expect((await run(MAY)).status).toBe(200);
    expect((await slipOf(intern, MAY))?.employerContributions).toContainEqual({
      name: 'T900 Intern insurance',
      value: 25_000,
      amountPaise: 25_000,
    });
    expect(
      (await slipOf(fullTime, MAY))?.employerContributions.map((l) => l.name),
    ).not.toContain('T900 Intern insurance');
  });

  it('prices a week that ends in the next month on its own month, and a version that starts mid-month by the month end', async () => {
    // March 2010 has five Mondays; the last, 29 March, ends on 4 April. Its payslip is a March one: the March
    // version ended on 31 March and the April version starts on 1 April, so March's version prices it.
    const esic = await call(boss, 'post', '', {
      name: 'T900 Weekly check',
      category: 'OTHER',
      kind: 'FLAT_PAISE',
      value: 100_000,
      effectiveFrom: '2010-03-01',
      effectiveTo: '2010-03-31',
    });
    expect(esic.status, JSON.stringify(esic.body)).toBe(201);
    const april = await call(boss, 'post', '', {
      name: 'T900 Weekly check',
      category: 'OTHER',
      kind: 'FLAT_PAISE',
      value: 900_000,
      effectiveFrom: '2010-04-01',
    });
    expect(april.status, JSON.stringify(april.body)).toBe(201);
    // The preview names the same one (March), and so does the weekly run (a fifth of 1,000.00).
    const preview = await call(boss, 'get', '/preview', undefined, {
      userId: weeklyPerson.id,
      month: MARCH,
    });
    expect(preview.body.lines).toContainEqual(
      expect.objectContaining({
        name: 'T900 Weekly check',
        amountPaise: 100_000,
      }),
    );
    const week = await http()
      .post('/api/v1/payslips/run')
      .set('Cookie', await sessionFor(accounts))
      .set('X-Requested-With', 'fetch')
      .send({ week: '2010-03-29' });
    expect(week.status, JSON.stringify(week.body)).toBe(200);
    const others = { month: { in: MONTHS }, userId: { notIn: userIds } };
    await prisma.payslipDeduction.deleteMany({ where: { payslip: others } });
    await prisma.payslipEarning.deleteMany({ where: { payslip: others } });
    await prisma.payslipEmployerContribution.deleteMany({
      where: { payslip: others },
    });
    await prisma.payslip.deleteMany({ where: others });
    const slip = await slipOf(weeklyPerson, MARCH);
    // The last of five weeks carries the rest of the month's 1,000.00: 1,000.00 - 4 x 200.00 = 200.00.
    expect(slip?.employerContributions).toContainEqual({
      name: 'T900 Weekly check',
      value: 100_000,
      amountPaise: 20_000,
    });
    // A used version cannot end before its last month, but may end on it.
    expect(
      (
        await call(boss, 'patch', `/${esic.body.id}`, {
          effectiveTo: '2010-03-30',
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await call(boss, 'patch', `/${esic.body.id}`, {
          effectiveTo: '2010-03-31',
        })
      ).status,
    ).toBe(200);
  });

  it('previews: 404 for an unknown person, 422 without a salary, 400 for a bad month', async () => {
    const q = (userId: string, month = MARCH) =>
      call(boss, 'get', '/preview', undefined, { userId, month });
    expect((await q('3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e')).status).toBe(404);
    expect((await q(recruiter.id)).status).toBe(422);
    expect((await q(fullTime.id, '2010-13')).status).toBe(400);
    expect((await q('nope')).status).toBe(400);
  });
});
