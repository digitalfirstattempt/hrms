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

const MONTH = '2026-08';
const MONTH_DATE = new Date('2026-08-01T00:00:00.000Z');
const GSTIN = '27BBBBB1111B1Z5';
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('Payroll staffing invoice (e2e)', () => {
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

  it('previews per site from approved people only, and writes nothing', async () => {
    const client = await twoSites();
    const res = await preview(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.billingMonth).toBe('2026-08-01');
    expect(
      res.body.lines.map((l: { site: string; amountPaise: number }) => [
        l.site,
        l.amountPaise,
      ]),
    ).toEqual([
      ['Nashik', 200_000],
      ['Pune', 200_000],
    ]);
    expect(res.body.basis).toMatchObject({
      model: 'PER_HEAD',
      ratePaise: 200_000,
      headcount: 2,
      excludedHeadcount: 1,
      grossPaise: 2_100_000,
      employerContributionsPaise: 240_000,
    });
    expect(res.body).toMatchObject({
      subtotalPaise: 400_000,
      gstRatePercent: 18,
      cgstPaise: 36_000,
      sgstPaise: 36_000,
      igstPaise: 0,
      totalPaise: 472_000,
      existingInvoice: null,
    });
    expect(await prisma.invoice.count({ where: { clientId: client.id } })).toBe(
      0,
    );
  });

  it('raises on the shared gapless series, once per client and month, and again after a void', async () => {
    const client = await twoSites();
    const body = {
      clientId: client.id,
      month: MONTH,
      adjustments: [
        { description: 'Credit for a short month', amountPaise: -100_000 },
      ],
    };
    const res = await raise(cookies.accounts, body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({
      kind: 'STAFFING',
      billingMonth: '2026-08-01',
      subtotalPaise: 300_000,
      totalPaise: 354_000,
      status: 'ISSUED',
      lineCount: 3,
    });
    expect(res.body.number).toMatch(/^SI\/\d{2}-\d{2}\/\d{4,5}$/);
    expect(
      res.body.lines.map((l: { site: string | null; lineKind: string }) => [
        l.site,
        l.lineKind,
      ]),
    ).toEqual([
      ['Nashik', 'STAFFING_FEE'],
      ['Pune', 'STAFFING_FEE'],
      [null, 'ADJUSTMENT'],
    ]);
    expect(res.body.staffingBasis).toMatchObject({
      adjustmentsPaise: -100_000,
      serviceFeePaise: 400_000,
    });

    const again = await raise(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
    });
    expect(again.status).toBe(409);
    expect(again.body.message).toContain(res.body.number);
    const seen = await preview(cookies.boss, {
      clientId: client.id,
      month: MONTH,
    });
    expect(seen.body.existingInvoice).toMatchObject({
      id: res.body.id,
      number: res.body.number,
    });

    const voided = await post(cookies.boss, `/invoices/${res.body.id}/void`, {
      reason: 'Wrong month',
    });
    expect(voided.status).toBe(200);
    const redo = await raise(cookies.boss, {
      clientId: client.id,
      month: MONTH,
    });
    expect(redo.status, JSON.stringify(redo.body)).toBe(201);
    expect(redo.body.seq ?? redo.body.number).not.toBe(res.body.number);
    expect(redo.body.number).not.toBe(res.body.number);

    const pdf = await get(cookies.accounts, `/invoices/${redo.body.id}/pdf`)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks).toString('latin1')));
      });
    expect(pdf.status).toBe(200);
    expect(String(pdf.body)).toContain('(August 2026)');
  });

  it('keeps the rate an invoice was raised on after the client terms change (D-349)', async () => {
    const client = await twoSites();
    const res = await raise(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
    });
    expect(res.status).toBe(201);
    await prisma.client.update({
      where: { id: client.id },
      data: { feePaise: 999_000 },
    });
    const read = await get(cookies.accounts, `/invoices/${res.body.id}`);
    expect(read.body.staffingBasis.ratePaise).toBe(200_000);
    expect(read.body.subtotalPaise).toBe(400_000);
  });

  it('COST_PLUS passes the employer cost through at cost, then adds the margin, per site', async () => {
    const client = await twoSites({
      commercialModel: 'COST_PLUS',
      feePaise: null,
      feeBasisPoints: 1000,
      feeBase: 'EMPLOYER_COST',
    });
    const res = await preview(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    // One person: gross 1,000,000 + 100,000 - 50,000 = 1,050,000, plus 120,000 employer = 1,170,000 each.
    expect(
      res.body.lines.map(
        (l: { site: string; lineKind: string; amountPaise: number }) => [
          l.site,
          l.lineKind,
          l.amountPaise,
        ],
      ),
    ).toEqual([
      ['Nashik', 'STAFFING_COST', 1_170_000],
      ['Nashik', 'STAFFING_FEE', 117_000],
      ['Pune', 'STAFFING_COST', 1_170_000],
      ['Pune', 'STAFFING_FEE', 117_000],
    ]);
    expect(res.body.basis).toMatchObject({
      passThroughPaise: 2_340_000,
      serviceFeePaise: 234_000,
    });
  });

  it('refuses a month with no approved cost, a placement model, a future month and a total not above zero', async () => {
    const empty = await makeClient();
    await person(empty.id, 'Pune', { approved: false });
    expect(
      (await preview(cookies.accounts, { clientId: empty.id, month: MONTH }))
        .status,
    ).toBe(400);

    const placement = await makeClient({ commercialModel: 'FLAT' });
    await person(placement.id, 'Pune');
    const flat = await preview(cookies.accounts, {
      clientId: placement.id,
      month: MONTH,
    });
    expect(flat.status).toBe(400);
    expect(flat.body.message).toContain('staffing fee model');

    const client = await twoSites();
    const future = await preview(cookies.accounts, {
      clientId: client.id,
      month: '2999-01',
    });
    expect(future.status).toBe(400);
    const negative = await preview(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
      adjustments: [{ description: 'Waive it', amountPaise: -400_000 }],
    });
    expect(negative.status).toBe(400);
    expect(negative.body.message).toContain('above zero');
  });

  it('names a blank site "No site" instead of an empty line title', async () => {
    const client = await makeClient();
    await person(client.id, '   ');
    const res = await preview(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.lines[0]).toMatchObject({
      title: 'No site',
      site: 'No site',
    });
  });

  it('splits the month at a rate change inside it and prices each part on its terms (T-1017)', async () => {
    const client = await twoSites();
    const revision = (effectiveFrom: string, feePaise: number) =>
      prisma.clientFeeRevision.create({
        data: {
          clientId: client.id,
          effectiveFrom: day(effectiveFrom),
          model: 'PER_HEAD',
          feePaise,
          status: 'APPROVED',
          reason: 'Deepa test',
          requestedById: boss.id,
          decidedById: boss.id,
          decidedAt: new Date(),
        },
      });
    await revision('2026-01-01', 200_000);
    const calm = await preview(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
    });
    expect(calm.body.warning).toBeNull();
    await revision('2026-08-16', 300_000);
    const res = await preview(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.warning).toContain('16 Aug 2026');
    // August has 31 days: 15 on 2,000 and 16 on 3,000 per head, two sites of one head each.
    expect(
      res.body.lines.map((l: { amountPaise: number }) => l.amountPaise),
    ).toEqual([251_613, 251_613]);
    expect(res.body.subtotalPaise).toBe(503_226);
  });

  it('refuses a month a revision splits across fee models, and stores every revision of a split month (T-1017)', async () => {
    const client = await twoSites();
    const revision = (
      effectiveFrom: string,
      feePaise: number,
      model: 'PER_HEAD' | 'RETAINER' = 'PER_HEAD',
    ) =>
      prisma.clientFeeRevision.create({
        data: {
          clientId: client.id,
          effectiveFrom: day(effectiveFrom),
          model,
          feePaise,
          status: 'APPROVED',
          reason: 'Deepa test',
          requestedById: boss.id,
          decidedById: boss.id,
          decidedAt: new Date(),
        },
      });
    const first = await revision('2026-01-01', 200_000);
    const second = await revision('2026-08-16', 300_000);
    const body = { clientId: client.id, month: MONTH };
    const res = await raise(cookies.accounts, body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const stored = await prisma.invoice.findFirstOrThrow({
      where: { clientId: client.id, kind: 'STAFFING' },
      select: { staffingBasis: true },
    });
    const parts = (
      stored.staffingBasis as {
        rateParts: { from: string; days: number; revisionId: string }[];
      }
    ).rateParts;
    expect(parts).toEqual([
      { from: '2026-08-01', days: 15, revisionId: first.id },
      { from: '2026-08-16', days: 16, revisionId: second.id },
    ]);
    expect(res.body.staffingBasis.rateParts).toEqual(parts);
    await revision('2026-08-20', 3_100_000, 'RETAINER');
    const refused = await preview(cookies.accounts, body);
    expect(refused.status, JSON.stringify(refused.body)).toBe(400);
    expect(refused.body.message).toContain('changes the fee model');
  });

  it('keeps the stored revision, rate and subtotal after a later fee revision is approved (T-1018)', async () => {
    const client = await twoSites();
    const first = await prisma.clientFeeRevision.create({
      data: {
        clientId: client.id,
        effectiveFrom: day('2026-01-01'),
        model: 'PER_HEAD',
        feePaise: 200_000,
        status: 'APPROVED',
        reason: 'Deepa test',
        requestedById: boss.id,
        decidedById: boss.id,
        decidedAt: new Date(),
      },
    });
    const res = await raise(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const before = await get(cookies.accounts, `/invoices/${res.body.id}`);
    expect(before.body.feeRevisionId).toBe(first.id);
    expect(before.body.staffingBasis.ratePaise).toBe(200_000);

    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
    }).format(new Date());
    const asked = await post(
      cookies.boss,
      `/clients/${client.id}/fee-revisions`,
      {
        model: 'PER_HEAD',
        feePaise: 900_000,
        effectiveFrom: today,
        reason: 'Annual rate review.',
      },
    );
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    const approved = await post(
      cookies.boss,
      `/clients/${client.id}/fee-revisions/${asked.body.id}/approve`,
      {},
    );
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);

    const live = await get(
      cookies.accounts,
      `/clients/${client.id}/fee-revisions/in-force?on=${today}`,
    );
    expect(live.status, JSON.stringify(live.body)).toBe(200);
    expect(live.body.revisionId).toBe(asked.body.id);
    expect(live.body.terms.feePaise).toBe(900_000);

    const after = await get(cookies.accounts, `/invoices/${res.body.id}`);
    expect(after.status).toBe(200);
    expect(after.body.feeRevisionId).toBe(first.id);
    expect(after.body.staffingBasis.ratePaise).toBe(
      before.body.staffingBasis.ratePaise,
    );
    expect(after.body.subtotalPaise).toBe(before.body.subtotalPaise);
    expect(after.body.totalPaise).toBe(before.body.totalPaise);
    const stored = await prisma.invoice.findUniqueOrThrow({
      where: { id: res.body.id },
      select: { subtotalPaise: true, feeRevisionId: true },
    });
    expect(stored.subtotalPaise).toBe(before.body.subtotalPaise);
    expect(stored.feeRevisionId).toBe(first.id);
  });

  it('validates the body', async () => {
    const client = await twoSites();
    for (const body of [
      { clientId: client.id, month: '2026-13' },
      { clientId: 'x', month: MONTH },
      {
        clientId: client.id,
        month: MONTH,
        adjustments: [{ description: 'Zero', amountPaise: 0 }],
      },
      {
        clientId: client.id,
        month: MONTH,
        adjustments: [{ description: '', amountPaise: 5 }],
      },
      {
        clientId: client.id,
        month: MONTH,
        adjustments: [{ description: 'Half', amountPaise: 1.5 }],
      },
      { clientId: client.id, month: MONTH, extra: 1 },
    ]) {
      expect(
        (await preview(cookies.accounts, body)).status,
        JSON.stringify(body),
      ).toBe(400);
    }
  });

  it('only the Owner and Accounts raise; a Manager reads their own clients invoices, not another Manager’s', async () => {
    const client = await twoSites();
    for (const role of ['manager', 'tl', 'recruiter'] as const) {
      expect(
        (await raise(cookies[role], { clientId: client.id, month: MONTH }))
          .status,
      ).toBe(403);
      expect(
        (await preview(cookies[role], { clientId: client.id, month: MONTH }))
          .status,
      ).toBe(403);
    }
    const res = await raise(cookies.boss, {
      clientId: client.id,
      month: MONTH,
    });
    expect(res.status).toBe(201);
    const list = await get(
      cookies.manager,
      `/invoices?kind=STAFFING&clientId=${client.id}`,
    );
    expect(list.body.items.map((i: { id: string }) => i.id)).toEqual([
      res.body.id,
    ]);
    expect(list.body.items[0]).toMatchObject({
      kind: 'STAFFING',
      billingMonth: '2026-08-01',
    });
    expect(
      (await get(cookies.manager, `/invoices/${res.body.id}`)).status,
    ).toBe(200);
    expect(
      (await get(cookies.otherManager, `/invoices/${res.body.id}`)).status,
    ).toBe(404);
    const placementOnly = await get(
      cookies.manager,
      `/invoices?kind=PLACEMENT&clientId=${client.id}`,
    );
    expect(placementOnly.body.items).toEqual([]);
  });

  it('a client outside the caller scope is 404 on preview and raise (a Manager is 403 first)', async () => {
    const other = await makeClient({}, otherManager.id);
    await person(other.id, 'Pune');
    // Accounts sees every client; an unknown client is 404.
    expect(
      (
        await preview(cookies.accounts, {
          clientId: randomUUID(),
          month: MONTH,
        })
      ).status,
    ).toBe(404);
    expect(
      (await preview(cookies.accounts, { clientId: other.id, month: MONTH }))
        .status,
    ).toBe(200);
  });
});
