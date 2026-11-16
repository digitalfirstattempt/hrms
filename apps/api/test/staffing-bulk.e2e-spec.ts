import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  ensureCompanySettings,
  restoreCompanySettings,
} from './company-settings-fixture.js';
import {
  type TestUser,
  bootApp,
  createDeepa,
  sessionFor,
  userIds,
} from './helpers.js';

const TAG = `Deepa Bulk ${randomUUID().slice(0, 8)}`;
const MONTH = '2026-08';
const MONTH_DATE = new Date('2026-08-01T00:00:00.000Z');
const GSTIN = '27BBBBB1111B1Z5';
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('Bulk staffing invoices (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  let manager: TestUser;
  let otherManager: TestUser;
  let accounts: TestUser;
  let tl: TestUser;
  let recruiter: TestUser;
  const cookies = {} as Record<
    'boss' | 'manager' | 'otherManager' | 'accounts' | 'tl' | 'recruiter',
    string
  >;
  const clientIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const post = (cookie: string, path: string, body: object) =>
    http()
      .post(`/api/v1${path}`)
      .set('Cookie', cookie)
      .set('X-Requested-With', 'e2e')
      .send(body);
  const get = (cookie: string, path: string) =>
    http().get(`/api/v1${path}`).set('Cookie', cookie);
  const raise = (cookie: string, body: object) =>
    post(cookie, '/invoices/staffing', body);
  const preview = (cookie: string, body: object) =>
    post(cookie, '/invoices/staffing/preview', body);

  type Terms = {
    commercialModel?: 'PER_HEAD' | 'RETAINER' | 'MARKUP' | 'COST_PLUS' | 'FLAT';
    feePaise?: number | null;
    feeBasisPoints?: number | null;
    feeBase?: 'GROSS_PAY' | 'EMPLOYER_COST' | null;
  };

  const makeClient = async (terms: Terms = {}, managerId = manager.id) => {
    const client = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `${TAG} ${randomUUID().slice(0, 6)}`,
        serviceType: 'PAYROLL_STAFFING',
        gstin: GSTIN,
        address: '7 Sample Lane, Pune, Maharashtra 411002',
        commercialModel: terms.commercialModel ?? 'PER_HEAD',
        feePaise: terms.feePaise === undefined ? 200_000 : terms.feePaise,
        feeBasisPoints: terms.feeBasisPoints ?? null,
        feeBase: terms.feeBase ?? null,
        managerId,
        createdById: boss.id,
      },
      select: { id: true, name: true },
    });
    clientIds.push(client.id);
    return client;
  };

  /** A person deployed at `site`, with a payslip, and optionally a client-approved timesheet for the month. */
  async function person(
    clientId: string,
    site: string,
    options: { approved?: boolean; payslip?: boolean } = {},
  ) {
    const user = await createDeepa('RECRUITER', tl.id);
    const deployment = await prisma.employeeDeployment.create({
      data: {
        clientId,
        userId: user.id,
        createdById: boss.id,
        site,
        startsOn: day('2026-01-01'),
      },
      select: { id: true },
    });
    if (options.payslip !== false) {
      await prisma.payslip.create({
        data: {
          userId: user.id,
          generatedById: boss.id,
          month: MONTH_DATE,
          grossPaise: 1_000_000,
          earningsPaise: 100_000,
          unpaidLeavePaise: 50_000,
          employerContributionsPaise: 120_000,
        },
      });
    }
    if (options.approved !== false) {
      await prisma.deploymentTimesheet.create({
        data: {
          deploymentId: deployment.id,
          month: MONTH_DATE,
          status: 'CLIENT_APPROVED',
          verifiedAt: new Date(),
          verifiedById: boss.id,
          approverName: 'Deepa client',
          approvedOn: day('2026-08-31'),
          clientApprovedAt: new Date(),
          clientApprovedById: boss.id,
          createdById: boss.id,
        },
      });
    }
    return user;
  }

  /** Pune: one approved person and one without approval; Nashik: one approved person. */
  async function twoSites(terms: Terms = {}) {
    const client = await makeClient(terms);
    await person(client.id, 'Pune');
    await person(client.id, 'Pune', { approved: false });
    await person(client.id, 'Nashik');
    return client;
  }

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    await ensureCompanySettings(prisma);
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    otherManager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    tl = await createDeepa('TL', manager.id);
    recruiter = await createDeepa('RECRUITER', tl.id);
    cookies.boss = await sessionFor(boss);
    cookies.manager = await sessionFor(manager);
    cookies.otherManager = await sessionFor(otherManager);
    cookies.accounts = await sessionFor(accounts);
    cookies.tl = await sessionFor(tl);
    cookies.recruiter = await sessionFor(recruiter);
  });

  afterAll(async () => {
    await restoreCompanySettings(prisma);
    const mine = { clientId: { in: clientIds } };
    await prisma.invoiceVoid.deleteMany({ where: { invoice: mine } });
    await prisma.invoiceLine.deleteMany({ where: { invoice: mine } });
    await prisma.invoice.deleteMany({ where: mine });
    await prisma.deploymentTimesheet.deleteMany({
      where: { deployment: { clientId: { in: clientIds } } },
    });
    await prisma.payslip.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.employeeDeploymentChange.deleteMany({
      where: { deployment: { clientId: { in: clientIds } } },
    });
    await prisma.employeeDeployment.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.clientChange.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.clientSiteBillingChange.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.clientBillingSite.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.clientSiteBilling.deleteMany({
      where: { clientId: { in: clientIds } },
    });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  const bulk = (cookie: string) =>
    get(
      cookie,
      `/invoices/staffing/bulk?month=${MONTH}&q=${encodeURIComponent(TAG)}&pageSize=100`,
    );
  type Row = {
    site: string | null;
    status: string;
    problem: string | null;
    invoice: { number: string } | null;
  };
  const rowsOf = (
    body: { items: { clientId: string; rows: Row[] }[] },
    id: string,
  ) => body.items.find((i) => i.clientId === id)?.rows ?? [];

  it('previews every client with its problems and raises the ticked ones on their own numbers', async () => {
    const good1 = await makeClient();
    await person(good1.id, 'Pune');
    const good2 = await makeClient();
    await person(good2.id, 'Pune');
    await person(good2.id, 'Pune');
    const noCost = await makeClient();
    await person(noCost.id, 'Pune', { approved: false });
    const noTerms = await makeClient({
      commercialModel: 'FLAT',
      feePaise: null,
    });
    await person(noTerms.id, 'Pune');

    const res = await bulk(cookies.accounts);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.total).toBe(4);
    expect(rowsOf(res.body, good1.id)[0]).toMatchObject({
      status: 'READY',
      problem: null,
    });
    expect(rowsOf(res.body, noCost.id)[0].status).toBe('PROBLEM');
    expect(rowsOf(res.body, noCost.id)[0].problem).toMatch(/approved cost/);
    expect(rowsOf(res.body, noTerms.id)[0].status).toBe('PROBLEM');
    expect(
      await prisma.invoice.count({ where: { clientId: { in: clientIds } } }),
    ).toBe(0);

    const raised = await post(cookies.boss, '/invoices/staffing/bulk', {
      month: MONTH,
      items: [
        { clientId: good1.id },
        { clientId: noCost.id },
        { clientId: good2.id },
      ],
    });
    expect(raised.status, JSON.stringify(raised.body)).toBe(200);
    expect(raised.body).toMatchObject({ raised: 2, failed: 1 });
    const [r1, r2, r3] = raised.body.results;
    expect(r1.invoice.number).toBeTruthy();
    expect(r2.error).toMatch(/approved cost/);
    expect(r3.invoice.number).not.toBe(r1.invoice.number);

    const after = await bulk(cookies.boss);
    expect(rowsOf(after.body, good1.id)[0]).toMatchObject({
      status: 'INVOICED',
      invoice: { number: r1.invoice.number },
    });

    const twice = await post(cookies.boss, '/invoices/staffing/bulk', {
      month: MONTH,
      items: [{ clientId: good1.id }],
    });
    expect(twice.body).toMatchObject({ raised: 0, failed: 1 });
    expect(twice.body.results[0].error).toMatch(/already has staffing invoice/);
  });

  it('lists one row per site for a client billed per site', async () => {
    const client = await twoSites();
    const set = await request(app.getHttpServer())
      .put(`/api/v1/clients/${client.id}/site-billing`)
      .set('Cookie', cookies.boss)
      .set('X-Requested-With', 'e2e')
      .send({ mode: 'PER_SITE', sites: [] });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    const res = await bulk(cookies.boss);
    expect(rowsOf(res.body, client.id).map((r) => r.site)).toEqual([
      'Nashik',
      'Pune',
    ]);
    const raised = await post(cookies.boss, '/invoices/staffing/bulk', {
      month: MONTH,
      items: [{ clientId: client.id, site: 'Pune' }],
    });
    expect(raised.body).toMatchObject({ raised: 1, failed: 0 });
    const after = await bulk(cookies.boss);
    expect(rowsOf(after.body, client.id).map((r) => r.status)).toEqual([
      'READY',
      'INVOICED',
    ]);
  });

  it('refuses a future month, a repeated tick, and every other role', async () => {
    const client = await makeClient();
    expect(
      (
        await post(cookies.boss, '/invoices/staffing/bulk', {
          month: '2999-01',
          items: [{ clientId: client.id }],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post(cookies.boss, '/invoices/staffing/bulk', {
          month: MONTH,
          items: [{ clientId: client.id }, { clientId: client.id }],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post(cookies.boss, '/invoices/staffing/bulk', {
          month: MONTH,
          items: [],
        })
      ).status,
    ).toBe(400);
    for (const who of ['manager', 'tl', 'recruiter'] as const) {
      expect((await bulk(cookies[who])).status).toBe(403);
      expect(
        (
          await post(cookies[who], '/invoices/staffing/bulk', {
            month: MONTH,
            items: [{ clientId: client.id }],
          })
        ).status,
      ).toBe(403);
    }
  });
});
