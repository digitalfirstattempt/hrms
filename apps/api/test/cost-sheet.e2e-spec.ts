import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { readXlsx } from './../src/candidate-import/xlsx-reader.js';
import { parseCsv } from './../src/leads/lead-csv.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  deleteAgencySubscriptions,
  sessionFor,
  userIds,
} from './helpers.js';

const MONTH = '2032-05';
const MONTH_DATE = new Date('2032-05-01T00:00:00.000Z');
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('Monthly payroll cost sheet (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const agencyIds: string[] = [];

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
        agencyId: BOOTSTRAP_AGENCY_ID,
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
    // e5 spent 10 days at the first client and 21 at the second: the payslip splits 10/31 and 21/31 (T-1003).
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
        agencyId: BOOTSTRAP_AGENCY_ID,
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
    await deleteAgencySubscriptions(prisma, agencyIds);
    await prisma.agency.deleteMany({ where: { id: { in: agencyIds } } });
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
      headcount: 3,
      payslipCount: 3,
      approvedTimesheets: 1,
      grossPaise: 5_258_065,
      benefitsPaise: 50_000,
      adjustmentsPaise: 60_000,
      employerContributionsPaise: 600_000,
      totalCostPaise: 5_968_065,
    });
    expect(res.body.totals).toMatchObject({
      headcount: 4,
      payslipCount: 3,
      totalCostPaise: 5_968_065,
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
      headcount: 5,
      payslipCount: 3,
      grossPaise: 5_258_065,
      totalCostPaise: 5_968_065,
    });
    expect(res.body.totals).toMatchObject({
      headcount: 6,
      totalCostPaise: 5_968_065,
    });
  });

  it('splits a person moved between clients by days and the rows add up to the payroll', async () => {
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
      grossPaise: 1_541_935,
      employerContributionsPaise: 100_000,
      totalCostPaise: 1_641_935,
    });
    const boss = await get(
      (await org()).boss,
      `/payroll-cost-sheet?month=${MONTH}&clientId=${second.id}`,
    );
    expect((await boss.expect(200)).body.totals.totalCostPaise).toBe(1_641_935);
  });

  it('does not count days on hold, and falls back to calendar days when a person is on hold all month', async () => {
    const { boss, manager, tl } = await org().then(async (o) => ({
      ...o,
    }));
    const a = await client(manager);
    const b = await client(manager);
    const [p, q] = await Promise.all(
      [0, 1].map(() => createDeepa('RECRUITER', tl.id)),
    );
    // p: 10 days at a, then 21 days at b of which the log puts the last 11 on hold: 10 working days each.
    const da = await deploy(
      a.id,
      p.id,
      boss.id,
      'Pune',
      '2032-05-01',
      '2032-05-10',
      'ENDED',
    );
    const db = await deploy(b.id, p.id, boss.id, 'Goa', '2032-05-11');
    await prisma.employeeDeploymentChange.createMany({
      data: [
        {
          deploymentId: da.id,
          toStatus: 'ACTIVE',
          changedById: boss.id,
          createdAt: day('2032-01-01'),
        },
        {
          deploymentId: db.id,
          toStatus: 'ACTIVE',
          changedById: boss.id,
          createdAt: day('2032-05-11'),
        },
        {
          deploymentId: db.id,
          fromStatus: 'ACTIVE',
          toStatus: 'ON_HOLD',
          changedById: boss.id,
          createdAt: day('2032-05-21'),
        },
      ],
    });
    await payslip(p.id, boss.id, { grossPaise: 1_000_001 });
    // q is on hold for the whole month at a: the calendar days still carry the payslip.
    const dq = await deploy(
      a.id,
      q.id,
      boss.id,
      'Pune',
      '2032-01-01',
      null,
      'ACTIVE',
    );
    await prisma.employeeDeploymentChange.create({
      data: {
        deploymentId: dq.id,
        toStatus: 'ON_HOLD',
        changedById: boss.id,
        createdAt: day('2032-01-01'),
      },
    });
    await payslip(q.id, boss.id, { grossPaise: 500_000 });
    const sheet = async (id: string) =>
      (
        await (
          await get(
            manager,
            `/payroll-cost-sheet?month=${MONTH}&clientId=${id}`,
          )
        ).expect(200)
      ).body;
    const ra = await sheet(a.id);
    const rb = await sheet(b.id);
    expect(ra.items[0].headcount).toBe(2);
    expect(rb.items[0].headcount).toBe(1);
    expect(rb.items[0].grossPaise).toBe(500_000);
    expect(ra.totals.grossPaise + rb.totals.grossPaise).toBe(1_500_001);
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

  it('never shows one agency the clients, people or payroll cost of another (T-1003)', async () => {
    const { boss } = await build();
    const other = await prisma.agency.create({
      data: { name: 'Deepa Staffing Z' },
      select: { id: true },
    });
    agencyIds.push(other.id);
    const otherBoss = await createDeepa('BOSS', null, { agencyId: other.id });
    const otherClient = await prisma.client.create({
      data: {
        agencyId: other.id,
        name: `Deepa Other ${randomUUID().slice(0, 8)}`,
        serviceType: 'PAYROLL_STAFFING',
        managerId: otherBoss.id,
        createdById: otherBoss.id,
      },
      select: { id: true, name: true },
    });
    const person = await createDeepa('RECRUITER', otherBoss.id, {
      agencyId: other.id,
    });
    await deploy(otherClient.id, person.id, otherBoss.id, 'Pune', '2032-01-01');
    await payslip(person.id, otherBoss.id, { grossPaise: 5_000_000 });

    const own = await (
      await get(
        otherBoss,
        `/payroll-cost-sheet?month=${MONTH}&clientId=${otherClient.id}`,
      )
    ).expect(200);
    expect(own.body.total).toBe(1);
    expect(own.body.totals.grossPaise).toBe(5_000_000);

    const byId = await (
      await get(
        boss,
        `/payroll-cost-sheet?month=${MONTH}&clientId=${otherClient.id}`,
      )
    ).expect(200);
    expect(byId.body).toMatchObject({ total: 0, items: [] });
    expect(byId.body.totals.totalCostPaise).toBe(0);
    const bySearch = await (
      await get(
        boss,
        `/payroll-cost-sheet?month=${MONTH}&q=${encodeURIComponent(otherClient.name)}`,
      )
    ).expect(200);
    expect(bySearch.body.total).toBe(0);
    // The other agency's payroll is not in the Owner's totals either.
    const all = await (
      await get(boss, `/payroll-cost-sheet?month=${MONTH}`)
    ).expect(200);
    const mine = await (
      await get(otherBoss, `/payroll-cost-sheet?month=${MONTH}`)
    ).expect(200);
    expect(mine.body.totals.grossPaise).toBe(5_000_000);
    expect(
      all.body.items.map((i: { clientId: string }) => i.clientId),
    ).not.toContain(otherClient.id);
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
    expect(page2.body.totals.totalCostPaise).toBe(5_968_065);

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

  describe('export (T-983)', () => {
    type Sheet = {
      items: Record<string, string | number>[];
      totals: Record<string, number>;
      total: number;
    };

    /** The screen's read, every row on one page. */
    const screen = async (user: TestUser, extra = '') =>
      (
        await (
          await get(
            user,
            `/payroll-cost-sheet?month=${MONTH}&pageSize=100${extra}`,
          )
        ).expect(200)
      ).body as Sheet;

    async function download(
      user: TestUser,
      format: 'CSV' | 'XLSX',
      extra = '',
      month = MONTH,
    ) {
      const cookie = await sessionFor(user);
      return http()
        .get(
          `/api/v1/payroll-cost-sheet/export?month=${month}&format=${format}${extra}`,
        )
        .set('Cookie', cookie)
        .buffer(true)
        .parse((res, callback) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => callback(null, Buffer.concat(chunks)));
        });
    }

    const rupees = (paise: number) => (paise / 100).toFixed(2);
    const code = (n: number) => `CLI-${String(n).padStart(4, '0')}`;

    /** The cells the screen's rows and totals must give, as CSV text. */
    function expected(sheet: Sheet): string[][] {
      const figs = (f: Record<string, string | number>) => [
        String(f.headcount),
        String(f.payslipCount),
        String(f.approvedTimesheets),
        rupees(Number(f.grossPaise)),
        rupees(Number(f.benefitsPaise)),
        rupees(Number(f.adjustmentsPaise)),
        rupees(Number(f.employerContributionsPaise)),
        rupees(Number(f.totalCostPaise)),
      ];
      return [
        ...sheet.items.map((r) => [
          String(r.clientName),
          code(Number(r.clientCode)),
          String(r.site),
          ...figs(r),
        ]),
        [`All ${sheet.total} client sites`, '', '', ...figs(sheet.totals)],
      ];
    }

    const csvText = (res: request.Response) =>
      (res.body as Buffer).toString('utf8').replace('﻿', '');
    const csvRows = (res: request.Response) =>
      parseCsv(csvText(res))
        .slice(1)
        .map((r) => r.fields);

    /** Numbers read back from Excel lose trailing zeros: compare numbers as numbers. */
    const sameCell = (a: string, b: string) =>
      a === b || (a !== '' && b !== '' && Number(a) === Number(b));

    it('gives a CSV whose rows and totals equal the screen read, for the Owner, the Manager and Accounts', async () => {
      const { boss, accounts, manager, first, second } = await build();
      for (const user of [boss, accounts]) {
        const res = await download(user, 'CSV', `&clientId=${first.id}`);
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toContain('text/csv');
        expect(res.headers['content-disposition']).toContain(
          `payroll-cost-sheet-${MONTH}.csv`,
        );
        expect(csvRows(res)).toEqual(
          expected(await screen(user, `&clientId=${first.id}`)),
        );
        const other = await download(user, 'CSV', `&clientId=${second.id}`);
        expect(csvRows(other)).toEqual(
          expected(await screen(user, `&clientId=${second.id}`)),
        );
      }
      const rows = csvRows(await download(manager, 'CSV'));
      expect(rows).toEqual(expected(await screen(manager)));
      expect(rows).toHaveLength(3);
      // Pune (3 people, one approved timesheet): 5968065 paise in all, then the totals row.
      expect(rows[1].slice(2)).toEqual([
        'Pune',
        '3',
        '3',
        '1',
        '52580.65',
        '500.00',
        '600.00',
        '6000.00',
        '59680.65',
      ]);
      expect(rows[2][0]).toBe('All 2 client sites');
    });

    it('gives an Excel file with the same rows as the CSV', async () => {
      const { manager, boss, first } = await build();
      // The Owner sees every client in the shared database, so the Owner's file is pinned to this test's client.
      for (const [user, only] of [
        [manager, ''],
        [boss, `&clientId=${first.id}`],
      ] as const) {
        const csv = csvRows(await download(user, 'CSV', only));
        const res = await download(user, 'XLSX', only);
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toContain('spreadsheetml.sheet');
        expect(res.headers['content-disposition']).toContain(
          `payroll-cost-sheet-${MONTH}.xlsx`,
        );
        const sheet = readXlsx(res.body as Buffer)
          .slice(1)
          .map((r) => r.fields);
        expect(sheet).toHaveLength(csv.length);
        csv.forEach((row, i) =>
          row.forEach((cell, j) =>
            expect(sameCell(sheet[i][j] ?? '', cell)).toBe(true),
          ),
        );
      }
    });

    it('keeps a Manager to their own clients and refuses roles that cannot read the sheet', async () => {
      const { manager, otherManager, tl, recruiter, second, first } =
        await build();
      // A client of another Manager is absent: only a zero totals row.
      const hidden = csvRows(
        await download(manager, 'CSV', `&clientId=${second.id}`),
      );
      expect(hidden).toEqual(
        expected(await screen(manager, `&clientId=${second.id}`)),
      );
      expect(hidden).toHaveLength(1);
      expect(hidden[0][0]).toBe('All 0 client sites');
      expect(hidden[0][3]).toBe('0');
      const mine = csvRows(await download(otherManager, 'CSV'));
      expect(mine.map((r) => r[0])).not.toContain(first.name);
      expect(mine).toEqual(expected(await screen(otherManager)));
      for (const user of [tl, recruiter]) {
        expect((await download(user, 'CSV')).status).toBe(403);
        expect((await download(user, 'XLSX')).status).toBe(403);
      }
    });

    it('applies the search like the screen and refuses a bad month, client or format and a page parameter', async () => {
      const { manager, boss } = await build();
      const res = await download(manager, 'CSV', '&q=nash');
      expect(csvRows(res)).toEqual(expected(await screen(manager, '&q=nash')));
      expect(csvRows(res)).toHaveLength(2);
      expect((await download(boss, 'CSV', '', '2032-13')).status).toBe(400);
      expect((await download(boss, 'CSV', '&clientId=nope')).status).toBe(400);
      const cookie = await sessionFor(boss);
      for (const query of [
        `month=${MONTH}&format=PDF`,
        `month=${MONTH}&format=CSV&page=2`,
        `month=${MONTH}&format=CSV&pageSize=5`,
        `month=${MONTH}`,
        'format=CSV',
      ]) {
        await http()
          .get(`/api/v1/payroll-cost-sheet/export?${query}`)
          .set('Cookie', cookie)
          .expect(400);
      }
    });

    it('is only a zero totals row for a month with nobody deployed', async () => {
      const { manager } = await build();
      const rows = csvRows(await download(manager, 'CSV', '', '2031-12'));
      expect(rows).toEqual([
        [
          'All 0 client sites',
          '',
          '',
          '0',
          '0',
          '0',
          '0.00',
          '0.00',
          '0.00',
          '0.00',
          '0.00',
        ],
      ]);
      const xlsx = readXlsx(
        (await download(manager, 'XLSX', '', '2031-12')).body as Buffer,
      );
      expect(xlsx).toHaveLength(2);
    });

    it('quotes commas and quotes and defuses a leading formula in client and site names', async () => {
      const { manager, first, boss } = await build();
      const name = '=Deepa, "Sons" Ltd';
      await prisma.client.update({ where: { id: first.id }, data: { name } });
      await prisma.employeeDeployment.updateMany({
        where: { clientId: first.id, site: 'Nashik' },
        data: { site: '@Nashik, "North"' },
      });
      const res = await download(manager, 'CSV');
      const text = csvText(res);
      expect(text).toContain(`"'=Deepa, ""Sons"" Ltd"`);
      expect(text).toContain(`"'@Nashik, ""North"""`);
      expect(csvRows(res).map((r) => r[0])).toContain(`'${name}`);
      // The screen shows the name as stored.
      const onScreen = await screen(manager);
      expect(onScreen.items.map((r) => r.clientName)).toContain(name);
      // Excel keeps it as text with no guard character.
      const xlsx = readXlsx(
        (await download(boss, 'XLSX', `&clientId=${first.id}`)).body as Buffer,
      );
      expect(xlsx.map((r) => r.fields[0])).toContain(name);
    });
  });
});
