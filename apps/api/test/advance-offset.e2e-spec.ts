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

const GSTIN = '27BBBBB1111B1Z5';
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('Advance retainer offset against staffing invoices (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  let manager: TestUser;
  let accounts: TestUser;
  let tl: TestUser;
  let bossCookie: string;
  let accountsCookie: string;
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

  async function client() {
    const c = await prisma.client.create({
      data: {
        approvalStatus: 'APPROVED',
        agencyId: BOOTSTRAP_AGENCY_ID,
        name: `Deepa Retainer ${randomUUID().slice(0, 8)}`,
        serviceType: 'PAYROLL_STAFFING',
        gstin: GSTIN,
        address: '7 Sample Lane, Pune, Maharashtra 411002',
        commercialModel: 'PER_HEAD',
        feePaise: 200_000,
        managerId: manager.id,
        createdById: boss.id,
      },
      select: { id: true },
    });
    clientIds.push(c.id);
    return c.id;
  }

  /** One billed person for each month given (payslip and client-approved timesheet). */
  async function staff(clientId: string, months: string[]) {
    const user = await createDeepa('RECRUITER', tl.id);
    const deployment = await prisma.employeeDeployment.create({
      data: {
        clientId,
        userId: user.id,
        createdById: boss.id,
        site: 'Pune',
        startsOn: day('2026-01-01'),
      },
      select: { id: true },
    });
    for (const m of months) {
      await prisma.payslip.create({
        data: {
          userId: user.id,
          generatedById: boss.id,
          month: day(`${m}-01`),
          grossPaise: 1_000_000,
          earningsPaise: 100_000,
          unpaidLeavePaise: 50_000,
          employerContributionsPaise: 120_000,
        },
      });
      await prisma.deploymentTimesheet.create({
        data: {
          deploymentId: deployment.id,
          month: day(`${m}-01`),
          status: 'CLIENT_APPROVED',
          verifiedAt: new Date(),
          verifiedById: boss.id,
          approverName: 'Deepa client',
          approvedOn: day(`${m}-28`),
          clientApprovedAt: new Date(),
          clientApprovedById: boss.id,
          createdById: boss.id,
        },
      });
    }
  }

  const advance = (clientId: string, over: Record<string, unknown> = {}) =>
    post(accountsCookie, '/client-deposits', {
      clientId,
      kind: 'ADVANCE',
      title: 'Prepaid retainer',
      amountPaise: 300_000,
      receivedOn: '2026-08-01',
      autoOffset: true,
      ...over,
    });
  const raise = (clientId: string, month: string) =>
    post(accountsCookie, '/invoices/staffing', { clientId, month });
  const held = async (clientId: string) =>
    (
      await get(
        bossCookie,
        `/client-deposits?clientId=${clientId}&kind=ADVANCE&status=OPEN`,
      )
    ).body;

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    await ensureCompanySettings(prisma);
    boss = await createDeepa('BOSS');
    manager = await createDeepa('MANAGER', boss.id);
    accounts = await createDeepa('ACCOUNTS', manager.id);
    tl = await createDeepa('TL', manager.id);
    bossCookie = await sessionFor(boss);
    accountsCookie = await sessionFor(accounts);
  });

  afterAll(async () => {
    await restoreCompanySettings(prisma);
    const mine = { clientId: { in: clientIds } };
    await prisma.$executeRawUnsafe(
      'ALTER TABLE "client_deposit_entries" DISABLE TRIGGER "client_deposit_entries_append_only"',
    );
    await prisma.clientDepositEntry.deleteMany({
      where: { deposit: mine, kind: 'REVERSAL' },
    });
    await prisma.clientDepositEntry.deleteMany({ where: { deposit: mine } });
    await prisma.$executeRawUnsafe(
      'ALTER TABLE "client_deposit_entries" ENABLE TRIGGER "client_deposit_entries_append_only"',
    );
    await prisma.clientDeposit.deleteMany({ where: mine });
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
    await prisma.employeeDeployment.deleteMany({ where: mine });
    await prisma.clientChange.deleteMany({ where: mine });
    await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('offsets an advance against the next invoices until it runs out, and the balance shows', async () => {
    const id = await client();
    await staff(id, ['2026-09', '2026-10', '2026-11']);
    // Fee 2,000.00 per head + 18% GST = 2,360.00 = 236,000 paise per invoice; the advance is 3,000.00.
    const made = await advance(id);
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ autoOffset: true, expiresOn: null });

    const first = await raise(id, '2026-09');
    expect(first.status).toBe(201);
    expect(first.body.totalPaise).toBe(236_000);
    expect((await held(id)).heldPaise).toBe(64_000);
    const afterFirst = await get(bossCookie, `/invoices/${first.body.id}`);
    expect(afterFirst.body.settledPaise).toBe(236_000);
    expect(afterFirst.body.outstandingPaise).toBe(0);

    const second = await raise(id, '2026-10');
    expect(second.status).toBe(201);
    const afterSecond = await get(bossCookie, `/invoices/${second.body.id}`);
    expect(afterSecond.body.settledPaise).toBe(64_000);
    expect(afterSecond.body.outstandingPaise).toBe(172_000);
    expect((await held(id)).heldPaise).toBe(0);

    // Nothing left: a third invoice is raised in full.
    const third = await raise(id, '2026-11');
    expect(third.status).toBe(201);
    expect(
      (await get(bossCookie, `/invoices/${third.body.id}`)).body.settledPaise,
    ).toBe(0);

    const ledger = await get(
      bossCookie,
      `/client-deposits/${made.body.id}/entries`,
    );
    expect(
      ledger.body.items
        .filter((e: { kind: string }) => e.kind === 'OFFSET')
        .map((e: { amountPaise: number }) => e.amountPaise)
        .sort((a: number, b: number) => a - b),
    ).toEqual([64_000, 236_000]);
  });

  it('uses the oldest advance first and ignores an advance without automatic offset or one that expired', async () => {
    const id = await client();
    await staff(id, ['2026-09']);
    const plain = await advance(id, { autoOffset: false, title: 'Plain' });
    const expired = await advance(id, {
      title: 'Expired',
      expiresOn: '2026-08-31',
    });
    const oldest = await advance(id, {
      title: 'Oldest',
      amountPaise: 100_000,
      expiresOn: '2099-12-31',
    });
    const newest = await advance(id, { title: 'Newest', amountPaise: 400_000 });
    for (const r of [plain, expired, oldest, newest]) {
      expect(r.status).toBe(201);
    }
    const res = await raise(id, '2026-09');
    expect(res.status).toBe(201);
    const balance = async (depositId: string) =>
      (await get(bossCookie, `/client-deposits/${depositId}`)).body
        .balancePaise;
    expect(await balance(plain.body.id)).toBe(300_000);
    // The invoice is dated today (after 2026-08-31), so the expired advance is skipped.
    expect(await balance(expired.body.id)).toBe(300_000);
    expect(await balance(oldest.body.id)).toBe(0);
    expect(await balance(newest.body.id)).toBe(264_000);
  });

  it('uses the advance received earliest first, even when it was entered later (backdated)', async () => {
    const id = await client();
    await staff(id, ['2026-09']);
    const recent = await advance(id, {
      title: 'Recent',
      amountPaise: 300_000,
      receivedOn: '2026-08-20',
    });
    const backdated = await advance(id, {
      title: 'Backdated',
      amountPaise: 100_000,
      receivedOn: '2026-08-02',
    });
    expect(recent.status).toBe(201);
    expect(backdated.status).toBe(201);
    expect((await raise(id, '2026-09')).status).toBe(201);
    const balance = async (depositId: string) =>
      (await get(bossCookie, `/client-deposits/${depositId}`)).body
        .balancePaise;
    expect(await balance(backdated.body.id)).toBe(0);
    expect(await balance(recent.body.id)).toBe(164_000);
  });

  it('refuses an offset option on a security deposit and an expiry before receipt', async () => {
    const id = await client();
    const deposit = await advance(id, { kind: 'SECURITY_DEPOSIT' });
    expect(deposit.status).toBe(400);
    expect(JSON.stringify(deposit.body)).toMatch(/only an advance/i);
    const early = await advance(id, { expiresOn: '2026-07-31' });
    expect(early.status).toBe(400);
    expect(JSON.stringify(early.body)).toMatch(/expiry/i);
  });

  it('an offset reversed by hand returns the balance', async () => {
    const id = await client();
    await staff(id, ['2026-09']);
    const made = await advance(id);
    const raised = await raise(id, '2026-09');
    expect(raised.status).toBe(201);
    const ledger = await get(
      bossCookie,
      `/client-deposits/${made.body.id}/entries`,
    );
    const offset = ledger.body.items.find(
      (e: { kind: string }) => e.kind === 'OFFSET',
    );
    const reversed = await post(
      accountsCookie,
      `/client-deposits/${made.body.id}/entries/${offset.id}/reverse`,
      { reason: 'Invoice raised in error' },
    );
    expect(reversed.status).toBe(200);
    expect((await held(id)).heldPaise).toBe(300_000);
  });
});
