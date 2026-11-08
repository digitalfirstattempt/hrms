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

/** A month used by no other spec (T-1101, D-1120): January 2011. */
const MONTH = '2011-01';
const MONTH_DATE = new Date(`${MONTH}-01T00:00:00.000Z`);
const BASE = '/api/v1/employer-contribution-components';

describe('Employer cost on the basic wage (e2e, T-1101)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;
  let person: TestUser;
  let noBasic: TestUser;

  const http = () => request(app.getHttpServer());
  const as = async (
    user: TestUser,
    method: 'get' | 'post' | 'patch',
    url: string,
    body?: object,
  ) => {
    const req = http()
      [method](url)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch');
    return body ? req.send(body) : req;
  };

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    // Gross 50,000.00 with basic 20,000.00.
    person = await createDeepa('RECRUITER', manager.id, {
      salaryPaise: 5_000_000,
      basicSalaryPaise: 2_000_000,
      joiningDate: toDbDate('2000-06-01'),
    });
    // Gross 30,000.00 and no basic.
    noBasic = await createDeepa('RECRUITER', manager.id, {
      salaryPaise: 3_000_000,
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
    await prisma.salaryChange.deleteMany({
      where: {
        OR: [{ userId: { in: userIds } }, { changedById: { in: userIds } }],
      },
    });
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

  it('sets the basic wage with the salary, refusing one above it', async () => {
    const patch = async (body: object) =>
      as(accounts, 'patch', `/api/v1/employees/${noBasic.id}/salary`, body);
    expect(
      (await patch({ salaryPaise: 3_000_000, basicSalaryPaise: 3_500_000 }))
        .status,
    ).toBe(400);
    expect(
      (await patch({ salaryPaise: 3_000_000, basicSalaryPaise: -1 })).status,
    ).toBe(400);
    const res = await patch({
      salaryPaise: 3_000_000,
      basicSalaryPaise: 1_200_000,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.basicSalaryPaise).toBe(1_200_000);
    // Lowering the salary under a kept basic is refused too.
    expect((await patch({ salaryPaise: 1_000_000 })).status).toBe(400);
    // Left out keeps it; null clears it.
    expect(
      (await patch({ salaryPaise: 3_000_000 })).body.basicSalaryPaise,
    ).toBe(1_200_000);
    expect(
      (await patch({ salaryPaise: 3_000_000, basicSalaryPaise: null })).body
        .basicSalaryPaise,
    ).toBeNull();
    // Clearing the salary clears the basic.
    await patch({ salaryPaise: 3_000_000, basicSalaryPaise: 1_000_000 });
    expect(
      (await patch({ salaryPaise: null })).body.basicSalaryPaise,
    ).toBeNull();
    await patch({ salaryPaise: 3_000_000 });
  });

  it('logs a basic-only edit in the salary history', async () => {
    const patch = async (body: object) =>
      as(accounts, 'patch', `/api/v1/employees/${noBasic.id}/salary`, body);
    await patch({ salaryPaise: 3_000_000, basicSalaryPaise: 1_000_000 });
    const before = await prisma.salaryChange.count({
      where: { userId: noBasic.id },
    });
    expect(
      (await patch({ salaryPaise: 3_000_000, basicSalaryPaise: 1_100_000 }))
        .status,
    ).toBe(200);
    const rows = await prisma.salaryChange.findMany({
      where: { userId: noBasic.id },
      orderBy: { createdAt: 'desc' },
      take: 1,
    });
    expect(
      await prisma.salaryChange.count({ where: { userId: noBasic.id } }),
    ).toBe(before + 1);
    expect(rows[0]).toMatchObject({
      fromPaise: 3_000_000,
      toPaise: 3_000_000,
      fromBasicPaise: 1_000_000,
      toBasicPaise: 1_100_000,
      changedById: accounts.id,
    });
    // An identical save logs nothing.
    await patch({ salaryPaise: 3_000_000, basicSalaryPaise: 1_100_000 });
    expect(
      await prisma.salaryChange.count({ where: { userId: noBasic.id } }),
    ).toBe(before + 1);
    await patch({ salaryPaise: 3_000_000, basicSalaryPaise: null });
  });

  it('hides the basic wage from roles without salary access', async () => {
    const recruiter = await createDeepa('RECRUITER', manager.id);
    for (const viewer of [manager, recruiter]) {
      const detail = await as(viewer, 'get', `/api/v1/employees/${person.id}`);
      if (detail.status === 200) {
        expect(detail.body).not.toHaveProperty('basicSalaryPaise');
        expect(detail.body).not.toHaveProperty('salaryPaise');
      }
      const list = await as(
        viewer,
        'get',
        `/api/v1/employees?q=${encodeURIComponent(person.email)}`,
      );
      expect(list.status, JSON.stringify(list.body)).toBe(200);
      expect(list.body.items.map((r: { id: string }) => r.id)).toContain(
        person.id,
      );
      for (const row of list.body.items) {
        expect(row).not.toHaveProperty('basicSalaryPaise');
        expect(row).not.toHaveProperty('salaryPaise');
      }
    }
    // The Owner and Accounts do see it.
    const seen = await as(accounts, 'get', `/api/v1/employees/${person.id}`);
    expect(seen.body.basicSalaryPaise).toBe(2_000_000);
  });

  it('works a cost on the basic wage, and the preview agrees with the run', async () => {
    const make = async (name: string, wageBase?: string) => {
      const res = await as(boss, 'post', BASE, {
        name,
        category: 'OTHER',
        kind: 'PERCENT_OF_GROSS',
        value: 1000,
        effectiveFrom: '2010-12-01',
        ...(wageBase && { wageBase }),
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return res.body;
    };
    const basic = await make('T1101 On basic', 'BASIC');
    const gross = await make('T1101 On gross');
    expect(basic.wageBase).toBe('BASIC');
    expect(gross.wageBase).toBe('GROSS');
    expect(
      (
        await as(boss, 'post', BASE, {
          name: 'x',
          kind: 'FLAT_PAISE',
          value: 1,
          wageBase: 'NET',
        })
      ).status,
    ).toBe(400);

    const preview = async (user: TestUser) =>
      (
        await as(
          accounts,
          'get',
          `${BASE}/preview?userId=${user.id}&month=${MONTH}`,
        )
      ).body;
    const withBasic = await preview(person);
    expect(withBasic.basicPaise).toBe(2_000_000);
    expect(withBasic.lines).toContainEqual(
      expect.objectContaining({
        name: basic.name,
        wageBase: 'BASIC',
        basePaise: 2_000_000,
        amountPaise: 200_000,
      }),
    );
    expect(withBasic.lines).toContainEqual(
      expect.objectContaining({
        name: gross.name,
        wageBase: 'GROSS',
        basePaise: 5_000_000,
        amountPaise: 500_000,
      }),
    );
    // No basic set: the cost on the basic wage uses the gross.
    const fallback = await preview(noBasic);
    expect(fallback.basicPaise).toBeNull();
    expect(fallback.lines).toContainEqual(
      expect.objectContaining({
        name: basic.name,
        basePaise: 3_000_000,
        amountPaise: 300_000,
      }),
    );

    // The run writes the same amounts.
    const ran = await as(accounts, 'post', '/api/v1/payslips/run', {
      month: MONTH,
    });
    expect(ran.status, JSON.stringify(ran.body)).toBe(200);
    for (const [user, view] of [
      [person, withBasic],
      [noBasic, fallback],
    ] as const) {
      const slip = await prisma.payslip.findFirst({
        where: { userId: user.id, month: MONTH_DATE },
        select: {
          employerContributions: { select: { name: true, amountPaise: true } },
        },
      });
      for (const line of view.lines as {
        name: string;
        amountPaise: number;
      }[]) {
        if (!line.name.startsWith('T1101')) continue;
        expect(slip?.employerContributions).toContainEqual({
          name: line.name,
          amountPaise: line.amountPaise,
        });
      }
    }
    // The run pays every salaried person in the shared database: remove the others' payslips for this month.
    const others = { month: MONTH_DATE, userId: { notIn: userIds } };
    await prisma.payslipDeduction.deleteMany({ where: { payslip: others } });
    await prisma.payslipEarning.deleteMany({ where: { payslip: others } });
    await prisma.payslipEmployerContribution.deleteMany({
      where: { payslip: others },
    });
    await prisma.payslip.deleteMany({ where: others });
  });
});
