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

    const live = await get(cookies.manager, base);
    expect(live.body.total).toBe(1);
    const all = await get(cookies.manager, `${base}?includeCancelled=true`);
    expect(all.body.total).toBe(2);
    expect((await get(cookies.otherManager, base)).status).toBe(404);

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
});
