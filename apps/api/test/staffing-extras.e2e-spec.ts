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

const MONTH = '2026-09';
const MONTH_DATE = new Date('2026-09-01T00:00:00.000Z');
const GSTIN = '27BBBBB1111B1Z5';
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('Overtime, incentive and reimbursement billing (e2e)', () => {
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
  const extras = (clientId: string, rest = '') =>
    `/clients/${clientId}/staffing-extras${rest}`;

  const makeClient = async (managerId = manager.id) => {
    const client = await prisma.client.create({
      data: {
        name: `Deepa Staffing ${randomUUID().slice(0, 8)}`,
        serviceType: 'PAYROLL_STAFFING',
        gstin: GSTIN,
        address: '7 Sample Lane, Pune, Maharashtra 411002',
        commercialModel: 'PER_HEAD',
        feePaise: 200_000,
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
          approvedOn: day('2026-09-30'),
          clientApprovedAt: new Date(),
          clientApprovedById: boss.id,
          createdById: boss.id,
        },
      });
    }
    return user;
  }

  const approveBody = {
    approverName: 'Deepa client',
    approvedOn: '2026-09-30',
    note: 'Email from the client',
  };

  /** A client with one billed person, plus a record helper. */
  async function setup() {
    const client = await makeClient();
    const user = await person(client.id, 'Pune');
    return { client, user };
  }

  const record = (
    clientId: string,
    over: Record<string, unknown> = {},
    cookie = cookies.accounts,
  ) =>
    post(cookie, extras(clientId), {
      month: MONTH,
      kind: 'OVERTIME',
      description: 'Night shift hours',
      costPaise: 100_000,
      treatment: 'MARKUP',
      markupBasisPoints: 1000,
      ...over,
    });

  const recordApproved = async (
    clientId: string,
    over: Record<string, unknown> = {},
  ) => {
    const made = await record(clientId, over);
    expect(made.status).toBe(201);
    const done = await post(
      cookies.accounts,
      extras(clientId, `/${made.body.id}/approve`),
      approveBody,
    );
    expect(done.status).toBe(200);
    return done.body as { id: string };
  };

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
    await prisma.staffingExtraChange.deleteMany({ where: mine });
    await prisma.staffingExtra.deleteMany({ where: mine });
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

  it('writes are Owner and Accounts, reads add the client\'s own Manager; others are refused', async () => {
    const { client } = await setup();
    expect((await record(client.id, {}, cookies.boss)).status).toBe(201);
    expect((await record(client.id, {}, cookies.accounts)).status).toBe(201);
    expect((await record(client.id, {}, cookies.manager)).status).toBe(403);
    expect((await record(client.id, {}, cookies.tl)).status).toBe(403);
    expect((await record(client.id, {}, cookies.recruiter)).status).toBe(403);
    for (const who of ['boss', 'manager', 'accounts'] as const) {
      const res = await get(cookies[who], extras(client.id));
      expect(res.status, who).toBe(200);
      expect(res.body.total).toBe(2);
    }
    expect((await get(cookies.otherManager, extras(client.id))).status).toBe(
      404,
    );
    expect((await get(cookies.tl, extras(client.id))).status).toBe(403);
    expect(
      (await get(cookies.manager, extras(client.id, '/changes'))).body.total,
    ).toBe(2);
    expect(
      (await get(cookies.otherManager, extras(client.id, '/changes'))).status,
    ).toBe(404);
  });

  it('checks the treatment, the month and the person', async () => {
    const { client, user } = await setup();
    const bad = async (over: Record<string, unknown>, text: RegExp) => {
      const res = await record(client.id, over);
      expect(res.status, JSON.stringify(over)).toBe(400);
      expect(JSON.stringify(res.body)).toMatch(text);
    };
    await bad({ treatment: 'MARKUP', markupBasisPoints: null }, /markup/i);
    await bad({ treatment: 'MARKUP', markupBasisPoints: 10_001 }, /markup/i);
    await bad(
      { treatment: 'PASS_THROUGH', markupBasisPoints: 500 },
      /no markup/i,
    );
    await bad({ costPaise: 0 }, /above zero/i);
    await bad({ costPaise: 1.5 }, /whole paise/i);
    await bad({ month: '2999-01' }, /not started/i);
    await bad({ description: '   ' }, /describe/i);
    await bad({ employeeId: boss.id }, /not deployed/i);
    const ok = await record(client.id, {
      employeeId: user.id,
      kind: 'REIMBURSEMENT',
      treatment: 'PASS_THROUGH',
      markupBasisPoints: null,
    });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({
      status: 'PENDING',
      markupPaise: 0,
      billedPaise: 100_000,
      employee: { id: user.id },
    });
  });

  it('bills only client-approved amounts, at cost or with markup, and stores the treatment on the invoice', async () => {
    const { client } = await setup();
    const overtime = await recordApproved(client.id);
    const reimbursement = await recordApproved(client.id, {
      kind: 'REIMBURSEMENT',
      description: 'Travel to site',
      costPaise: 55_555,
      treatment: 'PASS_THROUGH',
      markupBasisPoints: null,
    });
    // Never approved: not on the preview.
    const pending = await record(client.id, { description: 'Pending only' });
    expect(pending.status).toBe(201);

    const pre = await preview(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
    });
    expect(pre.status).toBe(200);
    expect(pre.body.availableExtras.map((e: { id: string }) => e.id).sort())
      .toEqual([overtime.id, reimbursement.id].sort());
    // fee 200,000 + overtime 100,000 + 10,000 markup + reimbursement 55,555
    expect(pre.body.subtotalPaise).toBe(365_555);
    expect(pre.body.basis).toMatchObject({
      extrasCostPaise: 155_555,
      extrasMarkupPaise: 10_000,
    });

    const res = await raise(cookies.accounts, {
      clientId: client.id,
      month: MONTH,
    });
    expect(res.status).toBe(201);
    expect(res.body.subtotalPaise).toBe(365_555);
    expect(res.body.staffingBasis).toMatchObject({
      extrasCostPaise: 155_555,
      extrasMarkupPaise: 10_000,
    });
    const lines = res.body.lines.filter(
      (l: { lineKind: string }) => l.lineKind === 'STAFFING_EXTRA',
    );
    expect(
      lines
        .map((l: { feePaise: number; costPaise: number; markupBasisPoints: number }) => [
          l.feePaise,
          l.costPaise,
          l.markupBasisPoints,
        ])
        .sort(),
    ).toEqual([
      [110_000, 100_000, 1000],
      [55_555, 55_555, 0],
    ]);

    // Billed: tied to the invoice, not offered again, not cancellable.
    const list = await get(cookies.boss, extras(client.id, '?status=CLIENT_APPROVED'));
    expect(list.body.items).toHaveLength(2);
    expect(
      list.body.items.every(
        (e: { invoice: { number: string } | null }) =>
          e.invoice?.number === res.body.number,
      ),
    ).toBe(true);
    const cancelBilled = await post(
      cookies.boss,
      extras(client.id, `/${overtime.id}/cancel`),
      { reason: 'Mistake' },
    );
    expect(cancelBilled.status).toBe(409);
    expect(JSON.stringify(cancelBilled.body)).toContain(res.body.number);
    const log = await prisma.staffingExtraChange.count({
      where: { clientId: client.id, action: 'BILLED' },
    });
    expect(log).toBe(2);
  });

  it('a raised invoice keeps its treatment when nothing else may change it', async () => {
    const { client } = await setup();
    const e = await recordApproved(client.id);
    const res = await raise(cookies.boss, { clientId: client.id, month: MONTH });
    expect(res.status).toBe(201);
    // No endpoint edits the treatment; the stored line is what the invoice shows later.
    const row = await prisma.staffingExtra.findUniqueOrThrow({ where: { id: e.id } });
    await prisma.$executeRaw`UPDATE "staffing_extras" SET "markupBasisPoints" = 5000 WHERE "id" = ${e.id}`;
    const again = await get(cookies.boss, `/invoices/${res.body.id}`);
    const line = again.body.lines.find(
      (l: { lineKind: string }) => l.lineKind === 'STAFFING_EXTRA',
    );
    expect(row.markupBasisPoints).toBe(1000);
    expect(line).toMatchObject({ feePaise: 110_000, markupBasisPoints: 1000 });
  });

  it('bills the chosen amounts only: none with an empty list, 400 for one that is not available', async () => {
    const { client } = await setup();
    const a = await recordApproved(client.id);
    const pending = await record(client.id);
    const none = await preview(cookies.boss, {
      clientId: client.id,
      month: MONTH,
      extraIds: [],
    });
    expect(none.body.subtotalPaise).toBe(200_000);
    expect(none.body.availableExtras[0]).toMatchObject({
      id: a.id,
      included: false,
    });
    const notApproved = await raise(cookies.boss, {
      clientId: client.id,
      month: MONTH,
      extraIds: [pending.body.id],
    });
    expect(notApproved.status).toBe(400);
    const stranger = await raise(cookies.boss, {
      clientId: client.id,
      month: MONTH,
      extraIds: [randomUUID()],
    });
    expect(stranger.status).toBe(400);
    const res = await raise(cookies.boss, {
      clientId: client.id,
      month: MONTH,
      extraIds: [],
    });
    expect(res.status).toBe(201);
    expect(res.body.subtotalPaise).toBe(200_000);
    const after = await get(cookies.boss, extras(client.id, '?status=CLIENT_APPROVED'));
    expect(after.body.items[0].invoice).toBeNull();
  });

  it('only a pending amount is approved, only an unbilled one is cancelled, each with a reason or evidence', async () => {
    const { client } = await setup();
    const made = await record(client.id);
    const id = made.body.id as string;
    const approve = (body: object) =>
      post(cookies.accounts, extras(client.id, `/${id}/approve`), body);
    expect((await approve({ ...approveBody, note: ' ' })).status).toBe(400);
    expect((await approve({ ...approveBody, approvedOn: '2999-01-01' })).status).toBe(400);
    expect((await approve(approveBody)).status).toBe(200);
    expect((await approve(approveBody)).status).toBe(409);
    expect(
      (await post(cookies.boss, extras(client.id, `/${id}/cancel`), { reason: '' })).status,
    ).toBe(400);
    const cancelled = await post(cookies.boss, extras(client.id, `/${id}/cancel`), {
      reason: 'Client withdrew it',
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('CANCELLED');
    expect(
      (await post(cookies.boss, extras(client.id, `/${id}/cancel`), { reason: 'Again' })).status,
    ).toBe(409);
    expect((await approve(approveBody)).status).toBe(409);
    // Another client's route does not reach it.
    const other = await makeClient();
    expect(
      (await post(cookies.boss, extras(other.id, `/${id}/cancel`), { reason: 'x' })).status,
    ).toBe(404);
    // A cancelled amount is not billed.
    const pre = await preview(cookies.boss, { clientId: client.id, month: MONTH });
    expect(pre.body.availableExtras).toEqual([]);
  });

  it('voiding the invoice frees the amounts so they bill again, and the log shows it', async () => {
    const { client } = await setup();
    await recordApproved(client.id);
    const first = await raise(cookies.boss, { clientId: client.id, month: MONTH });
    expect(first.status).toBe(201);
    const voided = await post(cookies.boss, `/invoices/${first.body.id}/void`, {
      reason: 'Wrong month',
    });
    expect(voided.status).toBe(200);
    const list = await get(cookies.boss, extras(client.id));
    expect(list.body.items[0].invoice).toBeNull();
    const second = await raise(cookies.boss, { clientId: client.id, month: MONTH });
    expect(second.status).toBe(201);
    expect(second.body.subtotalPaise).toBe(310_000);
    const actions = (
      await prisma.staffingExtraChange.findMany({
        where: { clientId: client.id },
        orderBy: { createdAt: 'asc' },
        select: { action: true },
      })
    ).map((c) => c.action);
    expect(actions).toEqual([
      'RECORDED',
      'CLIENT_APPROVED',
      'BILLED',
      'RELEASED',
      'BILLED',
    ]);
  });

  it('the Audit Center reads the extras log', async () => {
    const { client } = await setup();
    await recordApproved(client.id);
    const res = await get(
      cookies.boss,
      `/audit-events?actorId=${accounts.id}&area=FINANCE`,
    );
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).toContain('Staffing extra: client approved');
  });
});
