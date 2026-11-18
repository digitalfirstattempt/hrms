import { BOOTSTRAP_AGENCY_ID } from './../src/common/agency.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ROLES } from '@fa/shared';
import request from 'supertest';
import { InvoicesService } from './../src/invoices/invoices.service.js';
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

const MONTH = '2026-08';
const MONTH_DATE = new Date('2026-08-01T00:00:00.000Z');
const GSTIN = '27BBBBB1111B1Z5';
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('Minimum billing (e2e)', () => {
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
  const put = (cookie: string, path: string, body: object) =>
    http()
      .put(`/api/v1${path}`)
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
        name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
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
    await prisma.clientBillingMinimumChange.deleteMany({ where: mine });
    await prisma.clientBillingMinimumException.deleteMany({ where: mine });
    await prisma.clientBillingMinimum.deleteMany({ where: mine });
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
    await prisma.clientApprovalChange.deleteMany({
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

  const path = (clientId: string, rest = '') =>
    `/clients/${clientId}/billing-minimum${rest}`;

  it('reads for Owner, own Manager and Accounts; writes for the Owner only', async () => {
    const client = await twoSites();
    for (const who of ['boss', 'manager', 'accounts'] as const) {
      const res = await get(cookies[who], path(client.id));
      expect(res.status, who).toBe(200);
      expect(res.body).toMatchObject({
        minMonthlyPaise: null,
        minHeadcount: null,
      });
    }
    expect((await get(cookies.otherManager, path(client.id))).status).toBe(404);
    expect((await get(cookies.tl, path(client.id))).status).toBe(403);
    expect((await get(cookies.recruiter, path(client.id))).status).toBe(403);
    const body = { minMonthlyPaise: 1_000_000 };
    for (const who of ['manager', 'accounts', 'tl', 'recruiter'] as const) {
      expect((await put(cookies[who], path(client.id), body)).status, who).toBe(
        403,
      );
    }
    expect(
      (
        await post(cookies.manager, path(client.id, '/exceptions'), {
          month: MONTH,
          kind: 'WAIVED',
          reason: 'Deepa asked',
        })
      ).status,
    ).toBe(403);
    const ok = await put(cookies.boss, path(client.id), body);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({
      minMonthlyPaise: 1_000_000,
      minHeadcount: null,
    });
    expect(ok.body.updatedBy).toMatchObject({ id: boss.id });
  });

  it('checks the figures against the fee model and logs only a real change', async () => {
    const retainer = await makeClient({
      commercialModel: 'RETAINER',
      feePaise: 500_000,
    });
    const r = await put(cookies.boss, path(retainer.id), {
      minMonthlyPaise: 1_000_000,
    });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toMatch(/retainer/i);

    const markup = await makeClient({
      commercialModel: 'MARKUP',
      feePaise: null,
      feeBasisPoints: 1000,
      feeBase: 'GROSS_PAY',
    });
    expect(
      (await put(cookies.boss, path(markup.id), { minHeadcount: 3 })).status,
    ).toBe(400);
    expect(
      (await put(cookies.boss, path(markup.id), { minMonthlyPaise: 0 })).status,
    ).toBe(400);
    expect(
      (await put(cookies.boss, path(markup.id), { minMonthlyPaise: 1.5 }))
        .status,
    ).toBe(400);
    expect(
      (await put(cookies.boss, path(markup.id), { minMonthlyPaise: 500_000 }))
        .status,
    ).toBe(200);

    const perHead = await makeClient();
    const body = { minMonthlyPaise: 900_000, minHeadcount: 4 };
    expect((await put(cookies.boss, path(perHead.id), body)).status).toBe(200);
    expect((await put(cookies.boss, path(perHead.id), body)).status).toBe(200);
    const changes = await get(cookies.manager, path(perHead.id, '/changes'));
    expect(changes.status).toBe(200);
    expect(changes.body.total).toBe(1);
    expect(changes.body.items[0]).toMatchObject({
      action: 'TERMS_SET',
      fromMinMonthlyPaise: null,
      toMinMonthlyPaise: 900_000,
      toMinHeadcount: 4,
    });
    const cleared = await put(cookies.boss, path(perHead.id), {});
    expect(cleared.body).toMatchObject({
      minMonthlyPaise: null,
      minHeadcount: null,
    });
    expect(
      (await get(cookies.boss, path(perHead.id, '/changes'))).body.total,
    ).toBe(2);
  });

  it('bills the minimum less the retainer, and no top-up when the retainer is above the minimum (T-1907)', async () => {
    const client = await twoSites(); // fee 400,000 for two approved people
    // a retainer needs a minimum monthly charge
    const alone = await put(cookies.boss, path(client.id), {
      retainerPaise: 100_000,
    });
    expect(alone.status).toBe(400);
    expect(JSON.stringify(alone.body)).toMatch(/minimum monthly charge/i);

    const set = await put(cookies.boss, path(client.id), {
      minMonthlyPaise: 1_000_000,
      retainerPaise: 300_000,
    });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect(set.body).toMatchObject({
      minMonthlyPaise: 1_000_000,
      retainerPaise: 300_000,
    });
    const changes = await get(cookies.manager, path(client.id, '/changes'));
    expect(changes.body.items[0]).toMatchObject({
      action: 'TERMS_SET',
      fromRetainerPaise: null,
      toRetainerPaise: 300_000,
    });
    // 1,000,000 minimum less 300,000 retainer less 400,000 fee = 300,000 top-up
    const res = await preview(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const top = res.body.lines.find(
      (l: { lineKind: string }) => l.lineKind === 'STAFFING_MINIMUM',
    );
    expect(top.amountPaise).toBe(300_000);
    expect(top.description).toMatch(/less the retainer/);
    expect(res.body.basis.minimum).toMatchObject({
      topUpPaise: 300_000,
      retainerPaise: 300_000,
    });

    // a retainer above the minimum leaves nothing to top up
    await put(cookies.boss, path(client.id), {
      minMonthlyPaise: 1_000_000,
      retainerPaise: 1_500_000,
    });
    const above = await preview(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
    });
    expect(above.status, JSON.stringify(above.body)).toBe(200);
    expect(
      above.body.lines.filter(
        (l: { lineKind: string }) => l.lineKind === 'STAFFING_MINIMUM',
      ),
    ).toEqual([]);
    expect(above.body.subtotalPaise).toBe(400_000);
  });

  it('prices a month with the commitment first and the monthly minimum over every site, in preview and on the invoice', async () => {
    const client = await twoSites(); // two approved people: Pune 1, Nashik 1 at 2,000 each
    await put(cookies.boss, path(client.id), {
      minMonthlyPaise: 1_200_000,
      minHeadcount: 5,
    });
    const res = await preview(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.minimumException).toBeNull();
    const minLines = res.body.lines.filter(
      (l: { lineKind: string }) => l.lineKind === 'STAFFING_MINIMUM',
    );
    // fee 400,000 + 3 short heads x 200,000 = 1,000,000; top-up 200,000 to 1,200,000
    expect(
      minLines.map(
        (l: {
          title: string;
          site: string | null;
          headcount: number | null;
          amountPaise: number;
        }) => [l.title, l.site, l.headcount, l.amountPaise],
      ),
    ).toEqual([
      ['Committed head count', null, 3, 600_000],
      ['Minimum monthly charge', null, null, 200_000],
    ]);
    expect(res.body.subtotalPaise).toBe(1_200_000);
    expect(res.body.basis.minimum).toEqual({
      minMonthlyPaise: 1_200_000,
      minHeadcount: 5,
      commitmentHeads: 3,
      commitmentPaise: 600_000,
      topUpPaise: 200_000,
      retainerPaise: 0,
      exception: null,
    });

    const raised = await raise(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
    });
    expect(raised.status, JSON.stringify(raised.body)).toBe(201);
    expect(raised.body.subtotalPaise).toBe(1_200_000);
    expect(raised.body.staffingBasis.minimum.topUpPaise).toBe(200_000);
    expect(
      raised.body.lines.filter(
        (l: { lineKind: string }) => l.lineKind === 'STAFFING_MINIMUM',
      ),
    ).toHaveLength(2);

    // A later change never moves a raised invoice (D-374).
    await put(cookies.boss, path(client.id), {});
    const again = await get(cookies.accounts, `/invoices/${raised.body.id}`);
    expect(again.body.subtotalPaise).toBe(1_200_000);
    expect(again.body.staffingBasis.minimum.minMonthlyPaise).toBe(1_200_000);
  });

  /** The same approved people, with a payslip and an approved timesheet in September too (a quarter end). */
  async function septemberFor(clientId: string) {
    const sept = new Date('2026-09-01T00:00:00.000Z');
    const deployments = await prisma.employeeDeployment.findMany({
      where: { clientId },
      select: { id: true, userId: true, timesheets: { select: { id: true } } },
    });
    for (const d of deployments) {
      if (d.timesheets.length === 0) continue;
      await prisma.payslip.create({
        data: {
          userId: d.userId,
          generatedById: boss.id,
          month: sept,
          grossPaise: 1_000_000,
          earningsPaise: 100_000,
          unpaidLeavePaise: 50_000,
          employerContributionsPaise: 120_000,
        },
      });
      await prisma.deploymentTimesheet.create({
        data: {
          deploymentId: d.id,
          month: sept,
          status: 'CLIENT_APPROVED',
          verifiedAt: new Date(),
          verifiedById: boss.id,
          approverName: 'Deepa client',
          approvedOn: day('2026-09-30'),
          clientApprovedAt: new Date(),
          clientApprovedById: boss.id,
          createdById: boss.id,
        },
      });
    }
  }

  it('bills a quarterly commitment shortfall once, at the quarter end (T-1150, D-1133)', async () => {
    const client = await twoSites(); // fee 400,000 a month
    expect(
      (
        await put(cookies.boss, path(client.id), {
          minQuarterlyPaise: 1_500_000,
        })
      ).status,
    ).toBe(200);
    const saved = await get(cookies.accounts, path(client.id));
    expect(saved.body.minQuarterlyPaise).toBe(1_500_000);
    const changes = await get(cookies.boss, path(client.id, '/changes'));
    expect(changes.body.items[0]).toMatchObject({
      fromMinQuarterlyPaise: null,
      toMinQuarterlyPaise: 1_500_000,
    });
    // August is not a quarter end: no true-up yet.
    const aug = await raise(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
    });
    expect(aug.status, JSON.stringify(aug.body)).toBe(201);
    expect(aug.body.subtotalPaise).toBe(400_000);
    expect(aug.body.staffingBasis.quarterTrueUpPaise).toBe(0);

    await septemberFor(client.id);
    const sep = await preview(cookies.accounts, {
      clientId: client.id,
      month: '2026-09',
    });
    expect(sep.status, JSON.stringify(sep.body)).toBe(200);
    const trueUp = sep.body.lines.filter(
      (l: { title: string }) => l.title === 'Quarterly minimum true-up',
    );
    // 1,500,000 less August 400,000 and September 400,000 (July was not billed here).
    expect(trueUp).toHaveLength(1);
    expect(trueUp[0].amountPaise).toBe(700_000);
    expect(sep.body.subtotalPaise).toBe(1_100_000);
    expect(sep.body.basis.quarterTrueUpPaise).toBe(700_000);

    const raised = await raise(cookies.accounts, {
      clientId: client.id,
      month: '2026-09',
    });
    expect(raised.status, JSON.stringify(raised.body)).toBe(201);
    expect(raised.body.subtotalPaise).toBe(1_100_000);
    expect(raised.body.staffingBasis.quarterTrueUpPaise).toBe(700_000);
    // Billed once: the month is invoiced, a second raise is refused.
    const twice = await raise(cookies.accounts, {
      clientId: client.id,
      month: '2026-09',
    });
    expect(twice.status).toBe(409);
  });

  it("refuses the quarter-end invoice until the quarter's earlier months are invoiced (T-1150)", async () => {
    const client = await twoSites();
    await put(cookies.boss, path(client.id), { minQuarterlyPaise: 1_500_000 });
    await septemberFor(client.id);
    // August has approved cost but no invoice: raising September first would bill a true-up that August then adds to.
    const early = await raise(cookies.accounts, {
      clientId: client.id,
      month: '2026-09',
    });
    expect(early.status, JSON.stringify(early.body)).toBe(409);
    expect(early.body.message).toMatch(/August 2026/);
    const aug = await raise(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
    });
    expect(aug.status, JSON.stringify(aug.body)).toBe(201);
    const sep = await raise(cookies.accounts, {
      clientId: client.id,
      month: '2026-09',
    });
    expect(sep.status, JSON.stringify(sep.body)).toBe(201);
    expect(sep.body.subtotalPaise).toBe(1_100_000);
  });

  it('refuses the quarter-end invoice when an earlier invoice has no readable basis (T-1150)', async () => {
    const client = await twoSites();
    await put(cookies.boss, path(client.id), { minQuarterlyPaise: 1_500_000 });
    await septemberFor(client.id);
    const aug = await raise(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
    });
    expect(aug.status, JSON.stringify(aug.body)).toBe(201);
    await prisma.invoice.update({
      where: { id: aug.body.id },
      data: { staffingBasis: { legacy: true } },
    });
    const sep = await raise(cookies.accounts, {
      clientId: client.id,
      month: '2026-09',
    });
    expect(sep.status, JSON.stringify(sep.body)).toBe(409);
    expect(sep.body.message).toMatch(/readable billing basis/);
  });

  it('a quarter that reaches the commitment bills no true-up and a waiver clears it', async () => {
    const met = await twoSites();
    await put(cookies.boss, path(met.id), { minQuarterlyPaise: 700_000 });
    await septemberFor(met.id);
    const aug = await raise(cookies.accounts, {
      clientId: met.id,
      month: MONTH,
    });
    expect(aug.status).toBe(201);
    const sep = await preview(cookies.accounts, {
      clientId: met.id,
      month: '2026-09',
    });
    expect(sep.status, JSON.stringify(sep.body)).toBe(200);
    expect(sep.body.subtotalPaise).toBe(400_000);
    expect(sep.body.basis.quarterTrueUpPaise).toBe(0);

    const waived = await twoSites();
    await put(cookies.boss, path(waived.id), { minQuarterlyPaise: 5_000_000 });
    await septemberFor(waived.id);
    const before = await preview(cookies.accounts, {
      clientId: waived.id,
      month: '2026-09',
    });
    expect(before.body.basis.quarterTrueUpPaise).toBe(4_600_000);
    const ex = await post(cookies.boss, path(waived.id, '/exceptions'), {
      month: '2026-09',
      kind: 'WAIVED',
      reason: 'Deepa agreed to waive it',
    });
    expect(ex.status, JSON.stringify(ex.body)).toBe(201);
    const after = await preview(cookies.accounts, {
      clientId: waived.id,
      month: '2026-09',
    });
    expect(after.body.basis.quarterTrueUpPaise).toBe(0);
  });

  it('refuses a quarterly commitment on a retainer', async () => {
    const client = await makeClient({
      commercialModel: 'RETAINER',
      feePaise: 500_000,
    });
    const res = await put(cookies.boss, path(client.id), {
      minQuarterlyPaise: 1_000_000,
    });
    expect(res.status).toBe(400);
  });

  it('the staffing quote adds the minimum to its total', async () => {
    const client = await twoSites();
    await put(cookies.boss, path(client.id), { minMonthlyPaise: 1_000_000 });
    const quote = await get(
      cookies.manager,
      `/clients/${client.id}/commercial-terms/staffing-quote?month=${MONTH}`,
    );
    expect(quote.status, JSON.stringify(quote.body)).toBe(200);
    // the quote counts every deployed person (3), so the fee is 600,000
    expect(quote.body).toMatchObject({
      feePaise: 600_000,
      minMonthlyPaise: 1_000_000,
      minimumTopUpPaise: 400_000,
      commitmentPaise: 0,
      totalPaise: 1_000_000,
    });
  });

  it('a minimum set from a later month does not apply to an earlier month (T-1151, D-1106)', async () => {
    const client = await twoSites();
    const quoteFor = (month: string) =>
      get(
        cookies.manager,
        `/clients/${client.id}/commercial-terms/staffing-quote?month=${month}`,
      );
    // From September: August is priced without it, September with it.
    const dated = await put(cookies.boss, path(client.id), {
      minMonthlyPaise: 1_000_000,
      effectiveFrom: '2026-09',
    });
    expect(dated.status, JSON.stringify(dated.body)).toBe(200);
    expect((await quoteFor('2026-08')).body).toMatchObject({
      minMonthlyPaise: null,
      totalPaise: 600_000,
    });
    expect((await quoteFor('2026-09')).body.minMonthlyPaise).toBe(1_000_000);
    // August's invoice preview is not topped up either.
    const aug = await preview(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
    });
    expect(aug.status, JSON.stringify(aug.body)).toBe(200);
    expect(aug.body.basis.minimum).toBeNull();
    expect(JSON.stringify(aug.body)).not.toContain('STAFFING_MINIMUM');

    // A step from August on top: August now has its figure, a later one its own.
    await put(cookies.boss, path(client.id), {
      minMonthlyPaise: 700_000,
      effectiveFrom: '2026-08',
    });
    expect((await quoteFor('2026-08')).body.minMonthlyPaise).toBe(700_000);
    expect((await quoteFor('2026-09')).body.minMonthlyPaise).toBe(1_000_000);
    // Before every step: none.
    expect((await quoteFor('2026-07')).body.minMonthlyPaise).toBeNull();

    // Equal to what already applies from that month: no new row.
    const before = await prisma.clientBillingMinimumChange.count({
      where: { clientId: client.id },
    });
    await put(cookies.boss, path(client.id), {
      minMonthlyPaise: 1_000_000,
      effectiveFrom: '2026-10',
    });
    expect(
      await prisma.clientBillingMinimumChange.count({
        where: { clientId: client.id },
      }),
    ).toBe(before);

    // A far step is listed as later, and a bad month is a 400.
    await put(cookies.boss, path(client.id), {
      minMonthlyPaise: 2_000_000,
      effectiveFrom: '2099-01',
    });
    const shown = await get(cookies.boss, path(client.id));
    expect(shown.body.later).toEqual([
      {
        effectiveFrom: '2099-01-01',
        minMonthlyPaise: 2_000_000,
        minHeadcount: null,
      },
    ]);
    expect(
      (
        await put(cookies.boss, path(client.id), {
          minMonthlyPaise: 1,
          effectiveFrom: '2026-13',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await put(cookies.manager, path(client.id), {
          minMonthlyPaise: 1,
          effectiveFrom: '2026-09',
        })
      ).status,
    ).toBe(403);
  });

  it('a save with no start month reaches the current month even when a dated step applies (T-1151, D-1106)', async () => {
    const client = await twoSites();
    const thisMonth = new Date()
      .toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
      .slice(0, 7);
    await put(cookies.boss, path(client.id), {
      minMonthlyPaise: 1_000_000,
      effectiveFrom: '2020-01',
    });
    const res = await put(cookies.boss, path(client.id), {
      minMonthlyPaise: 2_000_000,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      minMonthlyPaise: 2_000_000,
      effectiveFrom: `${thisMonth}-01`,
    });
    const quote = await get(
      cookies.manager,
      `/clients/${client.id}/commercial-terms/staffing-quote?month=${thisMonth}`,
    );
    expect(quote.body.minMonthlyPaise).toBe(2_000_000);
    // The change row compares with the figures in force, not the undated row.
    const change = await prisma.clientBillingMinimumChange.findFirst({
      where: { clientId: client.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(change).toMatchObject({
      fromMinMonthlyPaise: 1_000_000,
      toMinMonthlyPaise: 2_000_000,
    });
  });

  it('refuses a step that starts on or before an invoiced month', async () => {
    const client = await twoSites();
    const raised = await raise(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
    });
    expect(raised.status, JSON.stringify(raised.body)).toBe(201);
    const res = await put(cookies.boss, path(client.id), {
      minMonthlyPaise: 1_000_000,
      effectiveFrom: MONTH,
    });
    expect(res.status).toBe(409);
    expect(JSON.stringify(res.body)).toContain(raised.body.number);
    const after = await put(cookies.boss, path(client.id), {
      minMonthlyPaise: 1_000_000,
      effectiveFrom: '2026-09',
    });
    expect(after.status, JSON.stringify(after.body)).toBe(200);
  });

  it('a month exception waives or replaces the figures, once, with a reason, until it is cancelled', async () => {
    const client = await twoSites();
    await put(cookies.boss, path(client.id), { minMonthlyPaise: 1_000_000 });
    const base = path(client.id, '/exceptions');

    expect(
      (
        await post(cookies.boss, base, {
          month: MONTH,
          kind: 'WAIVED',
          minMonthlyPaise: 5,
          reason: 'x',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post(cookies.boss, base, {
          month: MONTH,
          kind: 'OVERRIDE',
          reason: 'x',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post(cookies.boss, base, {
          month: MONTH,
          kind: 'WAIVED',
          reason: ' ',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await post(cookies.boss, base, {
          month: '2026-13',
          kind: 'WAIVED',
          reason: 'x',
        })
      ).status,
    ).toBe(400);

    const waived = await post(cookies.boss, base, {
      month: MONTH,
      kind: 'WAIVED',
      reason: 'Client paused hiring',
    });
    expect(waived.status, JSON.stringify(waived.body)).toBe(201);
    expect(waived.body).toMatchObject({
      month: '2026-08-01',
      kind: 'WAIVED',
      cancelledAt: null,
    });
    expect(
      (
        await post(cookies.boss, base, {
          month: MONTH,
          kind: 'WAIVED',
          reason: 'again',
        })
      ).status,
    ).toBe(409);

    const waivedPreview = await preview(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
    });
    expect(waivedPreview.body.subtotalPaise).toBe(400_000);
    expect(waivedPreview.body.basis.minimum).toBeNull();
    // The preview names the exception that applied, even when it removed the minimum (T-1153, D-630).
    expect(waivedPreview.body.minimumException).toEqual({
      kind: 'WAIVED',
      reason: 'Client paused hiring',
    });

    const cancelled = await post(
      cookies.boss,
      `${base}/${waived.body.id}/cancel`,
      { reason: 'Hiring resumed' },
    );
    expect(cancelled.status).toBe(201);
    expect(cancelled.body.cancelledAt).not.toBeNull();
    expect(
      (
        await post(cookies.boss, `${base}/${waived.body.id}/cancel`, {
          reason: 'twice',
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await post(cookies.manager, `${base}/${waived.body.id}/cancel`, {
          reason: 'no',
        })
      ).status,
    ).toBe(403);

    const override = await post(cookies.boss, base, {
      month: MONTH,
      kind: 'OVERRIDE',
      minMonthlyPaise: 600_000,
      reason: 'Half minimum while ramping',
    });
    expect(override.status).toBe(201);
    const overridden = await preview(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
    });
    expect(overridden.body.subtotalPaise).toBe(600_000);
    expect(overridden.body.basis.minimum).toMatchObject({
      minMonthlyPaise: 600_000,
      topUpPaise: 200_000,
      exception: 'OVERRIDE',
    });
    expect(overridden.body.minimumException).toEqual({
      kind: 'OVERRIDE',
      reason: 'Half minimum while ramping',
    });

    const live = await get(cookies.manager, base);
    expect(live.body.total).toBe(1);
    const all = await get(cookies.manager, `${base}?includeCancelled=true`);
    expect(all.body.total).toBe(2);
    expect((await get(cookies.otherManager, base)).status).toBe(404);

    // The Audit Center lists the minimum billing steps (T-1153, D-631).
    const audit = await get(
      cookies.boss,
      `/audit-events?actorId=${boss.id}&area=CLIENTS`,
    );
    expect(audit.status).toBe(200);
    expect(
      audit.body.items.filter((e: { action: string }) =>
        e.action.startsWith('Minimum billing:'),
      ).length,
    ).toBeGreaterThanOrEqual(3);

    const log = await get(cookies.accounts, path(client.id, '/changes'));
    expect(log.body.items.map((c: { action: string }) => c.action)).toEqual([
      'EXCEPTION_ADDED',
      'EXCEPTION_CANCELLED',
      'EXCEPTION_ADDED',
      'TERMS_SET',
    ]);
  });

  it('refuses an exception for a month that is already invoiced', async () => {
    const client = await twoSites();
    const raised = await raise(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
    });
    expect(raised.status, JSON.stringify(raised.body)).toBe(201);
    const res = await post(cookies.boss, path(client.id, '/exceptions'), {
      month: MONTH,
      kind: 'WAIVED',
      reason: 'Too late',
    });
    expect(res.status).toBe(409);
    expect(JSON.stringify(res.body)).toContain(raised.body.number);
  });

  it('a raise stops with 409 when an exception is added or cancelled after its lines were built', async () => {
    const issue = InvoicesService.prototype.issue;
    const spy = vi.spyOn(InvoicesService.prototype, 'issue');
    try {
      // Added in between: the lines were built with the standing minimum.
      const added = await twoSites();
      await put(cookies.boss, path(added.id), { minMonthlyPaise: 1_000_000 });
      spy.mockImplementationOnce(async function (
        this: InvoicesService,
        ...args
      ) {
        const res = await post(cookies.boss, path(added.id, '/exceptions'), {
          month: MONTH,
          kind: 'WAIVED',
          reason: 'Raised at the same time',
        });
        expect(res.status).toBe(201);
        return issue.apply(this, args);
      });
      const first = await raise(cookies.accounts, {
        clientId: added.id,
        month: MONTH,
      });
      expect(first.status, JSON.stringify(first.body)).toBe(409);
      expect(JSON.stringify(first.body)).toMatch(
        /changed while the invoice was being raised/,
      );
      expect(
        await prisma.invoice.count({ where: { clientId: added.id } }),
      ).toBe(0);
      // A fresh raise sees the waiver.
      const retry = await raise(cookies.accounts, {
        clientId: added.id,
        month: MONTH,
      });
      expect(retry.status, JSON.stringify(retry.body)).toBe(201);
      expect(retry.body.subtotalPaise).toBe(400_000);
      expect(retry.body.staffingBasis.minimum).toBeNull();

      // Cancelled in between: the lines were built without the minimum.
      const cancelled = await twoSites();
      await put(cookies.boss, path(cancelled.id), {
        minMonthlyPaise: 1_000_000,
      });
      const ex = await post(cookies.boss, path(cancelled.id, '/exceptions'), {
        month: MONTH,
        kind: 'WAIVED',
        reason: 'Paused',
      });
      spy.mockImplementationOnce(async function (
        this: InvoicesService,
        ...args
      ) {
        const res = await post(
          cookies.boss,
          path(cancelled.id, `/exceptions/${ex.body.id}/cancel`),
          {
            reason: 'Resumed at the same time',
          },
        );
        expect(res.status).toBe(201);
        return issue.apply(this, args);
      });
      const second = await raise(cookies.accounts, {
        clientId: cancelled.id,
        month: MONTH,
      });
      expect(second.status, JSON.stringify(second.body)).toBe(409);
      const again = await raise(cookies.accounts, {
        clientId: cancelled.id,
        month: MONTH,
      });
      expect(again.status).toBe(201);
      expect(again.body.subtotalPaise).toBe(1_000_000);
    } finally {
      spy.mockRestore();
    }
  });

  it('warns when saved figures no longer fit the fee model, in the minimum and the quote', async () => {
    const client = await twoSites();
    await put(cookies.boss, path(client.id), {
      minMonthlyPaise: 1_000_000,
      minHeadcount: 4,
    });
    expect((await get(cookies.boss, path(client.id))).body.warning).toBeNull();
    const switched = await put(
      cookies.boss,
      `/clients/${client.id}/commercial-terms`,
      {
        model: 'RETAINER',
        feePaise: 500_000,
      },
    );
    expect(switched.status, JSON.stringify(switched.body)).toBe(200);
    const res = await get(cookies.boss, path(client.id));
    expect(res.body).toMatchObject({
      minMonthlyPaise: 1_000_000,
      minHeadcount: 4,
    });
    expect(res.body.warning).toMatch(/not applied/i);
    // The retainer starts today, so this month is priced on it.
    const thisMonth = new Date().toISOString().slice(0, 7);
    const quote = await get(
      cookies.boss,
      `/clients/${client.id}/commercial-terms/staffing-quote?month=${thisMonth}`,
    );
    expect(quote.status, JSON.stringify(quote.body)).toBe(200);
    expect(quote.body.minimumWarning).toMatch(/not applied/i);
    expect(quote.body.minimumTopUpPaise).toBe(0);
    expect(quote.body.commitmentPaise).toBe(0);
  });

  it('refuses to bill a minimum that cannot be priced or is over the invoice limit', async () => {
    // 100,000 heads committed at 2,000 each overflows a 32-bit line: cannot price.
    const big = await twoSites();
    await put(cookies.boss, path(big.id), { minHeadcount: 100_000 });
    const priced = await raise(cookies.accounts, {
      clientId: big.id,
      month: MONTH,
    });
    expect(priced.status).toBe(400);
    expect(JSON.stringify(priced.body)).toMatch(/cannot price/i);

    // A 2,000,000,000 paise minimum fits a line but its invoice total passes the limit.
    const over = await twoSites();
    await put(cookies.boss, path(over.id), { minMonthlyPaise: 2_000_000_000 });
    const res = await raise(cookies.accounts, {
      clientId: over.id,
      month: MONTH,
    });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toMatch(/over/i);
    expect(await prisma.invoice.count({ where: { clientId: over.id } })).toBe(
      0,
    );
  });
});
