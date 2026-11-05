import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

const MONTH = '2032-05';
const MONTH_DATE = new Date('2032-05-01T00:00:00.000Z');
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('Monthly payroll cost sheet (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());

  /** Sign in first; a supertest request is a thenable, so it is wrapped. */
  type Pending = { expect: (status: number) => request.Test };
  async function get(user: TestUser, path: string): Promise<Pending> {
    const cookie = await sessionFor(user);
    const test = http().get(`/api/v1${path}`).set('Cookie', cookie);
    return { expect: (status) => test.expect(status) };
  }

  async function org() {
    const boss = await createDeepa('BOSS');
    const manager = await createDeepa('MANAGER', boss.id);
    const otherManager = await createDeepa('MANAGER', boss.id);
    const tl = await createDeepa('TL', manager.id);
    const accounts = await createDeepa('ACCOUNTS', manager.id);
    const recruiter = await createDeepa('RECRUITER', tl.id);
    return { boss, manager, otherManager, tl, accounts, recruiter };
  }

  const client = (manager: TestUser) =>
    prisma.client.create({
      data: {
        name: `Deepa Cost ${randomUUID().slice(0, 8)}`,
        serviceType: 'PAYROLL_STAFFING',
        managerId: manager.id,
        createdById: manager.id,
      },
      select: { id: true, name: true },
    });

  const deploy = (
    clientId: string,
    userId: string,
    createdById: string,
    site: string,
    startsOn: string,
    endsOn: string | null = null,
    status: 'ACTIVE' | 'ENDED' = 'ACTIVE',
  ) =>
    prisma.employeeDeployment.create({
      data: {
        clientId,
        userId,
        createdById,
        site,
        startsOn: day(startsOn),
        endsOn: endsOn ? day(endsOn) : null,
        status,
      },
      select: { id: true },
    });

  const payslip = (
    userId: string,
    generatedById: string,
    extra: Record<string, unknown> = {},
  ) =>
    prisma.payslip.create({
      data: {
        userId,
        generatedById,
        month: MONTH_DATE,
        grossPaise: 1_000_000,
        ...extra,
      },
      select: { id: true },
    });

  /** Two clients: Pune (2 people, 1 approved timesheet) and Nashik (1 person) for the first, Goa for the second. */
  async function build() {
    const people = await org();
    const { boss, manager, otherManager } = people;
    const first = await client(manager);
    const second = await client(otherManager);
    const [e1, e2, e3, e4, e5] = await Promise.all(
      [0, 1, 2, 3, 4].map(() => createDeepa('RECRUITER', people.tl.id)),
    );
    const d1 = await deploy(first.id, e1.id, boss.id, 'Pune', '2032-01-01');
    await deploy(first.id, e2.id, boss.id, 'Pune', '2032-01-01');
    await deploy(first.id, e3.id, boss.id, 'Nashik', '2032-01-01');
    await deploy(second.id, e4.id, boss.id, 'Goa', '2032-01-01');
    // e5 spent 10 days at the first client and 21 at the second: the whole payslip lands on the second.
    await deploy(
      first.id,
      e5.id,
      boss.id,
      'Pune',
      '2032-01-01',
      '2032-05-10',
      'ENDED',
    );
    await deploy(second.id, e5.id, boss.id, 'Goa', '2032-05-11');

    const component = await prisma.earningComponent.create({
      data: {
        name: `Deepa conveyance ${randomUUID().slice(0, 8)}`,
        kind: 'FLAT_PAISE',
        value: 50_000,
        createdById: boss.id,
      },
      select: { id: true },
    });
    const p1 = await payslip(e1.id, boss.id, {
      grossPaise: 3_000_000,
      earningsPaise: 150_000,
      unpaidLeaveHalfDays: 2,
      unpaidLeavePaise: 40_000,
      employerContributionsPaise: 360_000,
    });
    await prisma.payslipEarning.createMany({
      data: [
        {
          payslipId: p1.id,
          componentId: component.id,
          name: 'Deepa conveyance',
          kind: 'FLAT_PAISE',
          value: 50_000,
          amountPaise: 50_000,
          sortOrder: 0,
        },
        {
          payslipId: p1.id,
          componentId: null,
          name: 'Approved incentives',
          kind: 'FLAT_PAISE',
          value: 100_000,
          amountPaise: 100_000,
          sortOrder: 1,
        },
      ],
    });
    await payslip(e2.id, boss.id, {
      grossPaise: 2_000_000,
      employerContributionsPaise: 240_000,
    });
    // A voided payslip never counts.
    await payslip(e2.id, boss.id, {
      grossPaise: 999_999,
      archivedAt: new Date(),
    });
    await payslip(e4.id, boss.id, {
      grossPaise: 1_000_000,
      employerContributionsPaise: 100_000,
    });
    await payslip(e5.id, boss.id, { grossPaise: 800_000 });

    await prisma.deploymentTimesheet.create({
      data: {
        deploymentId: d1.id,
        month: MONTH_DATE,
        status: 'CLIENT_APPROVED',
        verifiedAt: new Date(),
        verifiedById: boss.id,
        approverName: 'Deepa client',
        approvedOn: day('2032-05-31'),
        clientApprovedAt: new Date(),
        clientApprovedById: boss.id,
        createdById: boss.id,
      },
    });
    return { ...people, first, second };
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
  });

  afterAll(async () => {
    const owned = {
      OR: [{ managerId: { in: userIds } }, { createdById: { in: userIds } }],
    };
    await prisma.deploymentTimesheet.deleteMany({
      where: { deployment: { client: owned } },
    });
    await prisma.payslipEarning.deleteMany({
      where: { payslip: { userId: { in: userIds } } },
    });
    await prisma.payslip.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.earningComponent.deleteMany({
      where: { createdById: { in: userIds } },
    });
    await prisma.employeeDeploymentChange.deleteMany({
      where: { deployment: { client: owned } },
    });
    await prisma.employeeDeployment.deleteMany({ where: { client: owned } });
    await prisma.clientChange.deleteMany({ where: { client: owned } });
    await prisma.client.deleteMany({ where: owned });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('costs each client and site from the payslips of the people deployed there', async () => {
    const { manager, first } = await build();
    const res = await (
      await get(manager, `/payroll-cost-sheet?month=${MONTH}`)
    ).expect(200);

    expect(res.body.month).toBe(MONTH);
    expect(res.body.total).toBe(2);
    expect(res.body.items.map((r: { site: string }) => r.site)).toEqual([
      'Nashik',
      'Pune',
    ]);
    expect(res.body.items[0]).toMatchObject({
      clientId: first.id,
      headcount: 1,
      payslipCount: 0,
      grossPaise: 0,
      totalCostPaise: 0,
    });
    expect(res.body.items[1]).toMatchObject({
      clientId: first.id,
      clientName: first.name,
      headcount: 2,
      payslipCount: 2,
      approvedTimesheets: 1,
      grossPaise: 5_000_000,
      benefitsPaise: 50_000,
      adjustmentsPaise: 60_000,
      employerContributionsPaise: 600_000,
      totalCostPaise: 5_710_000,
    });
    expect(res.body.totals).toMatchObject({
      headcount: 3,
      payslipCount: 2,
      totalCostPaise: 5_710_000,
    });
  });

  it('groups sites that differ only in case or spacing and keeps the totals', async () => {
    const { manager, first, tl, boss } = await build();
    const [e6, e7] = await Promise.all(
      [0, 1].map(() => createDeepa('RECRUITER', tl.id)),
    );
    await deploy(first.id, e6.id, boss.id, 'pune ', '2032-01-01');
    await deploy(first.id, e7.id, boss.id, ' PUNE', '2032-01-01');
    const res = await (
      await get(manager, `/payroll-cost-sheet?month=${MONTH}`)
    ).expect(200);
    expect(res.body.total).toBe(2);
    expect(
      res.body.items.map((r: { site: string }) => r.site.toLowerCase()),
    ).toEqual(['nashik', 'pune']);
    expect(res.body.items[1]).toMatchObject({
      headcount: 4,
      payslipCount: 2,
      grossPaise: 5_000_000,
      totalCostPaise: 5_710_000,
    });
    expect(res.body.totals).toMatchObject({
      headcount: 5,
      totalCostPaise: 5_710_000,
    });
  });

  it('puts a person on the deployment that covers most of the month', async () => {
    const { otherManager, second } = await build();
    const res = await (
      await get(otherManager, `/payroll-cost-sheet?month=${MONTH}`)
    ).expect(200);
    expect(res.body.total).toBe(1);
    expect(res.body.items[0]).toMatchObject({
      clientId: second.id,
      site: 'Goa',
      headcount: 2,
      payslipCount: 2,
      grossPaise: 1_800_000,
      employerContributionsPaise: 100_000,
      totalCostPaise: 1_900_000,
    });
  });

  it('shows a Manager only their clients and the Owner and Accounts every client', async () => {
    const { boss, accounts, manager, otherManager, first, second } =
      await build();
    for (const user of [boss, accounts]) {
      const a = await (
        await get(
          user,
          `/payroll-cost-sheet?month=${MONTH}&clientId=${first.id}`,
        )
      ).expect(200);
      expect(a.body.total).toBe(2);
      const b = await (
        await get(
          user,
          `/payroll-cost-sheet?month=${MONTH}&clientId=${second.id}`,
        )
      ).expect(200);
      expect(b.body.total).toBe(1);
    }
    // A client of another Manager is simply not in the sheet.
    const hidden = await (
      await get(
        manager,
        `/payroll-cost-sheet?month=${MONTH}&clientId=${second.id}`,
      )
    ).expect(200);
    expect(hidden.body).toMatchObject({ total: 0, items: [] });
    expect(hidden.body.totals.totalCostPaise).toBe(0);
    const own = await (
      await get(
        otherManager,
        `/payroll-cost-sheet?month=${MONTH}&clientId=${first.id}`,
      )
    ).expect(200);
    expect(own.body.total).toBe(0);
  });

  it('pages the rows, keeps the totals over every row and searches client and site', async () => {
    const { manager, first } = await build();
    const page2 = await (
      await get(manager, `/payroll-cost-sheet?month=${MONTH}&pageSize=1&page=2`)
    ).expect(200);
    expect(page2.body).toMatchObject({ total: 2, page: 2, pageSize: 1 });
    expect(page2.body.items.map((r: { site: string }) => r.site)).toEqual([
      'Pune',
    ]);
    expect(page2.body.totals.totalCostPaise).toBe(5_710_000);

    const past = await (
      await get(manager, `/payroll-cost-sheet?month=${MONTH}&pageSize=1&page=9`)
    ).expect(200);
    expect(past.body).toMatchObject({ total: 2, items: [] });

    const bySite = await (
      await get(manager, `/payroll-cost-sheet?month=${MONTH}&q=nash`)
    ).expect(200);
    expect(bySite.body.items).toHaveLength(1);
    const byClient = await (
      await get(manager, `/payroll-cost-sheet?month=${MONTH}&q=${first.name}`)
    ).expect(200);
    expect(byClient.body.total).toBe(2);
    const wildcard = await (
      await get(manager, `/payroll-cost-sheet?month=${MONTH}&q=%25`)
    ).expect(200);
    expect(wildcard.body.total).toBe(0);
  });

  it('is empty for a month before anyone is deployed', async () => {
    const { manager } = await build();
    const res = await (
      await get(manager, '/payroll-cost-sheet?month=2031-12')
    ).expect(200);
    expect(res.body).toMatchObject({ total: 0, items: [] });
    expect(res.body.totals).toMatchObject({
      headcount: 0,
      totalCostPaise: 0,
    });
  });

  it('refuses TL and Recruiter and a bad month', async () => {
    const { tl, recruiter, boss } = await org();
    await (await get(tl, `/payroll-cost-sheet?month=${MONTH}`)).expect(403);
    await (
      await get(recruiter, `/payroll-cost-sheet?month=${MONTH}`)
    ).expect(403);
    await (await get(boss, '/payroll-cost-sheet')).expect(400);
    await (await get(boss, '/payroll-cost-sheet?month=2032-13')).expect(400);
    await (
      await get(boss, `/payroll-cost-sheet?month=${MONTH}&clientId=nope`)
    ).expect(400);
  });
});
