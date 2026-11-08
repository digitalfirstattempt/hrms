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

/** A month long past and used by no other spec (T-1100, D-1101). */
const MONTH = '2010-02';
const MONTH_DATE = new Date(`${MONTH}-01T00:00:00.000Z`);
const BASE = '/api/v1/employer-cost-exemptions';
const COST = 'T1100 Employer PF';

describe('Employer cost exemptions (e2e, T-1100)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;
  let recruiter: TestUser;
  let exempt: TestUser;
  let charged: TestUser;

  const http = () => request(app.getHttpServer());
  const call = async (
    user: TestUser,
    method: 'get' | 'post',
    path = '',
    body?: object,
    query?: object,
  ) => {
    const req = http()
      [method](path.startsWith('/api') ? path : `${BASE}${path}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch');
    if (query) req.query(query);
    return body ? req.send(body) : req;
  };
  const run = async () => {
    const res = await call(accounts, 'post', '/api/v1/payslips/run', {
      month: MONTH,
    });
    const others = { month: MONTH_DATE, userId: { notIn: userIds } };
    await prisma.payslipDeduction.deleteMany({ where: { payslip: others } });
    await prisma.payslipEarning.deleteMany({ where: { payslip: others } });
    await prisma.payslipEmployerContribution.deleteMany({
      where: { payslip: others },
    });
    await prisma.payslip.deleteMany({ where: others });
    return res;
  };
  const lineOf = async (user: TestUser) =>
    prisma.payslipEmployerContribution.findFirst({
      where: { name: COST, payslip: { userId: user.id, month: MONTH_DATE } },
      select: { amountPaise: true },
    });
  const wipePayslips = (users: TestUser[]) =>
    prisma.payslipEmployerContribution
      .deleteMany({
        where: { payslip: { userId: { in: users.map((u) => u.id) } } },
      })
      .then(() =>
        prisma.payslip.deleteMany({
          where: { userId: { in: users.map((u) => u.id) } },
        }),
      );

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    recruiter = await createDeepa('RECRUITER', manager.id);
    const pay = {
      salaryPaise: 2_000_000,
      joiningDate: toDbDate('2000-06-01'),
    };
    exempt = await createDeepa('RECRUITER', manager.id, pay);
    charged = await createDeepa('RECRUITER', manager.id, pay);
    expect(
      (
        await call(boss, 'post', '/api/v1/employer-contribution-components', {
          name: COST,
          kind: 'PERCENT_OF_GROSS',
          value: 1000,
          effectiveFrom: '2010-02-01',
          effectiveTo: '2010-02-28',
        })
      ).status,
    ).toBe(201);
  });

  afterAll(async () => {
    const mine = {
      OR: [{ userId: { in: userIds } }, { generatedById: { in: userIds } }],
    };
    await prisma.payslipEmployerContribution.deleteMany({
      where: { payslip: mine },
    });
    await prisma.payslip.deleteMany({ where: mine });
    await prisma.employerCostExemptionChange.deleteMany({
      where: { changedById: { in: userIds } },
    });
    await prisma.employerCostExemption.deleteMany({
      where: { createdById: { in: userIds } },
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

  it('only the Owner writes, the Owner and Accounts read, others are refused', async () => {
    const body = { userId: exempt.id, componentName: COST };
    for (const user of [manager, accounts, recruiter]) {
      expect((await call(user, 'post', '', body)).status).toBe(403);
    }
    for (const user of [manager, recruiter]) {
      expect((await call(user, 'get')).status).toBe(403);
    }
    expect((await call(accounts, 'get')).status).toBe(200);
    expect((await call(boss, 'get')).status).toBe(200);
  });

  it('validates and refuses unknown people and costs', async () => {
    expect((await call(boss, 'post', '', { userId: 'x' })).status).toBe(400);
    expect(
      (
        await call(boss, 'post', '', {
          userId: exempt.id,
          componentName: COST,
          extra: 1,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call(boss, 'post', '', {
          userId: exempt.id,
          componentName: 'No such cost',
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await call(boss, 'post', '', {
          userId: '3e5b8c4d-6f70-4b92-9cde-4f5a6b7c8d9e',
          componentName: COST,
        })
      ).status,
    ).toBe(404);
  });

  it('exempts a person: the preview shows it, the run skips it, an audit row is written', async () => {
    const created = await call(boss, 'post', '', {
      userId: exempt.id,
      componentName: COST,
      reason: ' Covered elsewhere ',
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      componentName: COST,
      reason: 'Covered elsewhere',
      user: { id: exempt.id },
    });
    expect(
      (
        await call(boss, 'post', '', { userId: exempt.id, componentName: COST })
      ).status,
    ).toBe(409);

    const list = await call(accounts, 'get', '', undefined, {
      userId: exempt.id,
    });
    expect(list.body.total).toBe(1);

    const preview = (user: TestUser) =>
      call(
        boss,
        'get',
        '/api/v1/employer-contribution-components/preview',
        undefined,
        { userId: user.id, month: MONTH },
      );
    const own = (await preview(exempt)).body.lines.find(
      (l: { name: string }) => l.name === COST,
    );
    expect(own).toMatchObject({ amountPaise: 0, skipped: 'EXEMPT' });
    const other = (await preview(charged)).body.lines.find(
      (l: { name: string }) => l.name === COST,
    );
    expect(other).toMatchObject({ amountPaise: 200_000, skipped: null });

    expect((await run()).status).toBeLessThan(300);
    expect(await lineOf(exempt)).toBeNull();
    expect(await lineOf(charged)).toMatchObject({ amountPaise: 200_000 });

    const audit = await prisma.employerCostExemptionChange.findMany({
      where: { exemptionId: created.body.id },
    });
    expect(audit).toMatchObject([{ action: 'CREATED', changedById: boss.id }]);
  });

  it('removing it charges the cost again and logs the removal', async () => {
    const [row] = (await call(boss, 'get', '', undefined, { userId: exempt.id }))
      .body.items;
    expect((await call(boss, 'post', `/${row.id}/archive`)).status).toBe(200);
    expect((await call(boss, 'post', `/${row.id}/archive`)).status).toBe(404);
    await wipePayslips([exempt, charged]);
    expect((await run()).status).toBeLessThan(300);
    expect(await lineOf(exempt)).toMatchObject({ amountPaise: 200_000 });
    const audit = await prisma.employerCostExemptionChange.findMany({
      where: { exemptionId: row.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(audit.map((a) => a.action).sort()).toEqual(['ARCHIVED', 'CREATED']);
    expect(
      (
        await call(boss, 'post', '', { userId: exempt.id, componentName: COST })
      ).status,
    ).toBe(201);
  });
});
