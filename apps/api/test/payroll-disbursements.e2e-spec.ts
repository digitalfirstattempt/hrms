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

/** Months no other spec file uses. */
const MONTH = '2005-02';
const MONTH_DATE = new Date('2005-02-01T00:00:00.000Z');
const TOTALS_MONTH = '2005-03';
const TOTALS_MONTH_DATE = new Date('2005-03-01T00:00:00.000Z');
/** Net = 1,000,000 + 50,000 - 20,000 - 30,000 = 1,000,000 paise. */
const NET = 1_000_000;

describe('Salary disbursement reconciliation (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let boss: TestUser;
  let accounts: TestUser;

  const http = () => request(app.getHttpServer());
  const get = async (user: TestUser, url: string) =>
    http()
      .get(`/api/v1${url}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch');
  const post = async (user: TestUser, url: string, body: object) =>
    http()
      .post(`/api/v1${url}`)
      .set('Cookie', await sessionFor(user))
      .set('X-Requested-With', 'fetch')
      .send(body);

  /** A person and a payslip for them, net 1,000,000 paise. */
  async function payslip(
    month = MONTH_DATE,
    extra: Record<string, unknown> = {},
  ) {
    const person = await createDeepa('RECRUITER', null, {
      name: `Disb ${randomUUID().slice(0, 8)}`,
    });
    const slip = await prisma.payslip.create({
      data: {
        userId: person.id,
        generatedById: boss.id,
        month,
        grossPaise: 1_000_000,
        earningsPaise: 50_000,
        unpaidLeavePaise: 20_000,
        deductionsPaise: 30_000,
        approvedAt: new Date(),
        approvedById: boss.id,
        ...extra,
      },
      select: { id: true, code: true },
    });
    return { ...slip, person };
  }

  const pay = (
    payslipId: string,
    body: Record<string, unknown> = {},
    user = accounts,
  ) =>
    post(user, '/payroll-disbursements', {
      payslipId,
      outcome: 'PAID',
      amountPaise: NET,
      reference: `UTR-${randomUUID().slice(0, 8)}`,
      paidOn: '2005-03-01',
      ...body,
    });

  const rowOf = async (payslipId: string, month = MONTH) => {
    const res = await get(
      boss,
      `/payroll-disbursements/reconciliation?month=${month}&pageSize=100`,
    );
    expect(res.status).toBe(200);
    return (res.body.items as { id: string; state: string }[]).find(
      (r) => r.id === payslipId,
    );
  };

  beforeAll(async () => {
    ({ app, prisma } = await bootApp());
    boss = await createDeepa('BOSS');
    accounts = await createDeepa('ACCOUNTS');
  });

  afterAll(async () => {
    const mine = { payslip: { userId: { in: userIds } } };
    await prisma.payslipDisbursementEvent.deleteMany({
      where: { disbursement: mine },
    });
    await prisma.payslipDisbursement.deleteMany({ where: mine });
    await prisma.payslipApprovalEvent.deleteMany({ where: mine });
    await prisma.payslipVoid.deleteMany({
      where: { payslip: { userId: { in: userIds } } },
    });
    await prisma.payslip.deleteMany({ where: { userId: { in: userIds } } });
    for (const role of [...ROLES].reverse()) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds }, role, reportsToId: { not: null } },
      });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('is for the Owner and Accounts only', async () => {
    const slip = await payslip();
    for (const role of ['MANAGER', 'TL', 'RECRUITER'] as const) {
      const user = await createDeepa(role);
      expect(
        (
          await get(
            user,
            `/payroll-disbursements/reconciliation?month=${MONTH}`,
          )
        ).status,
      ).toBe(403);
      expect(
        (await get(user, `/payroll-disbursements?payslipId=${slip.id}`)).status,
      ).toBe(403);
      expect((await pay(slip.id, {}, user)).status).toBe(403);
      expect(
        (await post(user, '/payroll-disbursements/approve', { month: MONTH }))
          .status,
      ).toBe(403);
      expect(
        (
          await post(user, '/payroll-disbursements/batch', {
            reference: 'X',
            paidOn: '2005-03-01',
            payslipIds: [slip.id],
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await post(user, `/payroll-disbursements/${randomUUID()}/reverse`, {
            reason: 'x',
          })
        ).status,
      ).toBe(403);
    }
    expect(
      (await get(boss, `/payroll-disbursements/reconciliation?month=${MONTH}`))
        .status,
    ).toBe(200);
    expect(
      (
        await get(
          accounts,
          `/payroll-disbursements/reconciliation?month=${MONTH}`,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await http().get(
          '/api/v1/payroll-disbursements/reconciliation?month=2005-02',
        )
      ).status,
    ).toBe(401);
  });

  it('records a part payment and then the rest, and reconciles it', async () => {
    const slip = await payslip();
    expect(await rowOf(slip.id)).toMatchObject({
      netPaise: NET,
      disbursedPaise: 0,
      balancePaise: NET,
      state: 'PENDING',
      exception: null,
    });

    const first = await pay(slip.id, {
      amountPaise: 400_000,
      reference: 'UTR-A',
    });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({
      status: 'PAID',
      amountPaise: 400_000,
      reference: 'UTR-A',
      paidOn: '2005-03-01',
      recordedBy: { id: accounts.id },
      reversedBy: null,
    });
    expect(await rowOf(slip.id)).toMatchObject({
      disbursedPaise: 400_000,
      balancePaise: 600_000,
      state: 'PART_PAID',
      exception: 'PART_PAID',
    });

    const over = await pay(slip.id, { amountPaise: 600_001 });
    expect(over.status).toBe(409);
    expect(over.body.message).toBe(
      'This is more than is still owed on this payslip.',
    );

    expect(
      (await pay(slip.id, { amountPaise: 600_000, reference: 'UTR-B' })).status,
    ).toBe(201);
    expect(await rowOf(slip.id)).toMatchObject({
      disbursedPaise: NET,
      balancePaise: 0,
      state: 'PAID',
      exception: null,
    });

    const list = await get(boss, `/payroll-disbursements?payslipId=${slip.id}`);
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(2);
    // One audit event per payment, written with the row.
    expect(
      await prisma.payslipDisbursementEvent.count({
        where: { disbursement: { payslipId: slip.id } },
      }),
    ).toBe(2);
  });

  it('refuses a bad payment', async () => {
    const slip = await payslip();
    const bad = async (body: Record<string, unknown>, status: number) =>
      expect((await pay(slip.id, body)).status).toBe(status);
    await bad({ amountPaise: 0 }, 400);
    await bad({ amountPaise: 1.5 }, 400);
    await bad({ amountPaise: NET + 1 }, 400);
    await bad({ reference: '   ' }, 400);
    await bad({ reference: 'x'.repeat(65) }, 400);
    await bad({ paidOn: '2005-02-31' }, 400);
    await bad({ paidOn: '2999-01-01' }, 400);
    await bad({ outcome: 'REVERSED' }, 400);
    await bad({ reason: 'Not for a payment.' }, 400);
    await bad({ outcome: 'FAILED' }, 400);
    await bad({ unknown: 1 }, 400);
    expect((await pay(randomUUID())).status).toBe(404);
    expect(
      await prisma.payslipDisbursement.count({ where: { payslipId: slip.id } }),
    ).toBe(0);
  });

  it('refuses the same reference twice on one payslip', async () => {
    const slip = await payslip();
    expect(
      (await pay(slip.id, { amountPaise: 100, reference: 'UTR-DUP' })).status,
    ).toBe(201);
    const again = await pay(slip.id, {
      amountPaise: 100,
      reference: 'UTR-DUP',
    });
    expect(again.status).toBe(409);
    expect(again.body.message).toBe(
      'This bank reference is already recorded for this payslip.',
    );
  });

  it('records a failure with the bank reason and keeps it out of the paid sum', async () => {
    const slip = await payslip();
    const failed = await pay(slip.id, {
      outcome: 'FAILED',
      reason: 'Account closed.',
      reference: 'UTR-F',
    });
    expect(failed.status).toBe(201);
    expect(failed.body).toMatchObject({
      status: 'FAILED',
      failureReason: 'Account closed.',
    });
    expect(await rowOf(slip.id)).toMatchObject({
      disbursedPaise: 0,
      state: 'PENDING',
      exception: 'FAILED',
      failedCount: 1,
    });
    // A payment in full after the failure clears the exception.
    expect((await pay(slip.id, { reference: 'UTR-OK' })).status).toBe(201);
    expect(await rowOf(slip.id)).toMatchObject({
      state: 'PAID',
      exception: null,
      failedCount: 1,
    });
  });

  it('reverses a payment with a reason and puts the amount back on the balance', async () => {
    const slip = await payslip();
    const paid = await pay(slip.id);
    const id = paid.body.id as string;
    expect(
      (await post(accounts, `/payroll-disbursements/${id}/reverse`, {})).status,
    ).toBe(400);
    expect(
      (
        await post(accounts, `/payroll-disbursements/${id}/reverse`, {
          reason: '  ',
        })
      ).status,
    ).toBe(400);

    const reversed = await post(boss, `/payroll-disbursements/${id}/reverse`, {
      reason: 'Returned by the bank.',
    });
    expect(reversed.status).toBe(200);
    expect(reversed.body).toMatchObject({
      status: 'REVERSED',
      reverseReason: 'Returned by the bank.',
      reversedBy: { id: boss.id },
    });
    expect(reversed.body.reversedAt).toEqual(expect.any(String));
    expect(await rowOf(slip.id)).toMatchObject({
      disbursedPaise: 0,
      balancePaise: NET,
      state: 'PENDING',
      exception: 'REVERSED',
      reversedCount: 1,
    });

    const again = await post(boss, `/payroll-disbursements/${id}/reverse`, {
      reason: 'Twice.',
    });
    expect(again.status).toBe(409);
    expect(
      (
        await post(boss, `/payroll-disbursements/${randomUUID()}/reverse`, {
          reason: 'x',
        })
      ).status,
    ).toBe(404);
    // A failed attempt is not a payment, so it cannot be reversed.
    const failed = await pay(slip.id, {
      outcome: 'FAILED',
      reason: 'Refused.',
      reference: 'UTR-R',
    });
    expect(
      (
        await post(boss, `/payroll-disbursements/${failed.body.id}/reverse`, {
          reason: 'x',
        })
      ).status,
    ).toBe(409);
    expect(
      await prisma.payslipDisbursementEvent.count({
        where: { disbursementId: id },
      }),
    ).toBe(2);
  });

  it('pays a batch under one reference, all or nothing', async () => {
    const a = await payslip();
    const b = await payslip();
    await pay(b.id, { amountPaise: 250_000, reference: 'UTR-PART' });
    const res = await post(accounts, '/payroll-disbursements/batch', {
      reference: 'UTR-BATCH',
      paidOn: '2005-03-01',
      payslipIds: [a.id, b.id],
    });
    expect(res.status).toBe(200);
    const amounts = (
      res.body.items as {
        payslipId: string;
        amountPaise: number;
        reference: string;
      }[]
    ).map((i) => [i.payslipId, i.amountPaise, i.reference]);
    expect(amounts).toEqual(
      expect.arrayContaining([
        [a.id, NET, 'UTR-BATCH'],
        [b.id, 750_000, 'UTR-BATCH'],
      ]),
    );
    expect(await rowOf(a.id)).toMatchObject({
      state: 'PAID',
      disbursedPaise: NET,
    });
    expect(await rowOf(b.id)).toMatchObject({
      state: 'PAID',
      disbursedPaise: NET,
    });

    // One payslip already paid in full fails the whole batch, and the other gets nothing.
    const c = await payslip();
    const refused = await post(accounts, '/payroll-disbursements/batch', {
      reference: 'UTR-BATCH-2',
      paidOn: '2005-03-01',
      payslipIds: [c.id, a.id],
    });
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain('is already paid in full.');
    expect((await rowOf(c.id))?.state).toBe('PENDING');

    const bad = (body: object) =>
      post(accounts, '/payroll-disbursements/batch', body);
    expect(
      (await bad({ reference: 'X', paidOn: '2005-03-01', payslipIds: [] }))
        .status,
    ).toBe(400);
    expect(
      (
        await bad({
          reference: 'X',
          paidOn: '2005-03-01',
          payslipIds: [c.id, c.id],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await bad({
          reference: 'X',
          paidOn: '2005-03-01',
          payslipIds: ['nope'],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await bad({
          reference: 'X',
          paidOn: '2005-03-01',
          payslipIds: [c.id, randomUUID()],
        })
      ).status,
    ).toBe(404);
    expect((await rowOf(c.id))?.state).toBe('PENDING');
  });

  it('will not void a payslip the bank has paid until the payment is reversed', async () => {
    const slip = await payslip();
    const paid = await pay(slip.id, { amountPaise: 1 });
    const blocked = await post(accounts, `/payslips/${slip.id}/void`, {
      reason: 'Wrong salary.',
    });
    expect(blocked.status).toBe(409);
    expect(blocked.body.message).toBe(
      'The bank has paid this payslip. Reverse the payment before voiding it.',
    );
    await post(accounts, `/payroll-disbursements/${paid.body.id}/reverse`, {
      reason: 'Returned.',
    });
    expect(
      (
        await post(accounts, `/payslips/${slip.id}/void`, {
          reason: 'Wrong salary.',
        })
      ).status,
    ).toBe(200);
    // A voided payslip is gone from the reconciliation and takes no payment.
    expect(await rowOf(slip.id)).toBeUndefined();
    expect((await pay(slip.id)).status).toBe(404);
    // Its payment trail stays readable.
    const trail = await get(
      boss,
      `/payroll-disbursements?payslipId=${slip.id}`,
    );
    expect(trail.body.items.map((r: { status: string }) => r.status)).toEqual([
      'REVERSED',
    ]);
  });

  it('totals the month, filters exceptions and pages', async () => {
    const pending = await payslip(TOTALS_MONTH_DATE);
    const part = await payslip(TOTALS_MONTH_DATE);
    const full = await payslip(TOTALS_MONTH_DATE);
    const failed = await payslip(TOTALS_MONTH_DATE);
    await pay(part.id, { amountPaise: 300_000 });
    await pay(full.id);
    await pay(failed.id, { outcome: 'FAILED', reason: 'Refused.' });

    const all = await get(
      boss,
      `/payroll-disbursements/reconciliation?month=${TOTALS_MONTH}`,
    );
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(4);
    expect(all.body.totals).toEqual({
      duePaise: 4 * NET,
      disbursedPaise: 300_000 + NET,
      balancePaise: 4 * NET - 300_000 - NET,
      exceptionCount: 2,
      unapprovedCount: 0,
      pendingCount: 2,
      partPaidCount: 1,
      paidCount: 1,
    });

    const exceptions = await get(
      boss,
      `/payroll-disbursements/reconciliation?month=${TOTALS_MONTH}&exceptionsOnly=true`,
    );
    expect(
      (exceptions.body.items as { id: string }[]).map((r) => r.id).sort(),
    ).toEqual([part.id, failed.id].sort());
    expect(exceptions.body.totals.exceptionCount).toBe(2);

    const paidOnly = await get(
      boss,
      `/payroll-disbursements/reconciliation?month=${TOTALS_MONTH}&state=PAID`,
    );
    expect(paidOnly.body.items.map((r: { id: string }) => r.id)).toEqual([
      full.id,
    ]);

    const search = await get(
      boss,
      `/payroll-disbursements/reconciliation?month=${TOTALS_MONTH}&q=${encodeURIComponent(pending.person.name)}`,
    );
    expect(search.body.items.map((r: { id: string }) => r.id)).toEqual([
      pending.id,
    ]);

    const paged = await get(
      boss,
      `/payroll-disbursements/reconciliation?month=${TOTALS_MONTH}&page=2&pageSize=3`,
    );
    expect(paged.body).toMatchObject({ total: 4, page: 2, pageSize: 3 });
    expect(paged.body.items).toHaveLength(1);

    for (const q of [
      '',
      'month=2005-13',
      `month=${TOTALS_MONTH}&state=NOPE`,
      `month=${TOTALS_MONTH}&exceptionsOnly=maybe`,
      `month=${TOTALS_MONTH}&pageSize=0`,
    ]) {
      expect(
        (await get(boss, `/payroll-disbursements/reconciliation?${q}`)).status,
      ).toBe(400);
    }
    expect(
      (await get(boss, '/payroll-disbursements?payslipId=nope')).status,
    ).toBe(400);
  });

  it('refuses payment until a second person approves, then pays', async () => {
    const approvalMonth = new Date('2005-04-01T00:00:00.000Z');
    const unapproved = { approvedAt: null, approvedById: null };
    // Run by Accounts: Accounts may not approve it, the Owner may.
    const byAccounts = await payslip(approvalMonth, {
      ...unapproved,
      generatedById: accounts.id,
    });
    // Run by the Owner: Accounts approves it, and the Owner could approve their own.
    const byBoss = await payslip(approvalMonth, unapproved);
    const row = async (id: string) => {
      const res = await get(
        accounts,
        '/payroll-disbursements/reconciliation?month=2005-04&pageSize=100',
      );
      return (res.body.items as Record<string, unknown>[]).find(
        (r) => r.id === id,
      );
    };
    expect(await row(byBoss.id)).toMatchObject({
      approvedAt: null,
      approvedBy: null,
      canApprove: true,
    });
    expect(await row(byAccounts.id)).toMatchObject({ canApprove: false });

    // Not approved: record and batch are 409 and write nothing.
    const early = await pay(byBoss.id, { paidOn: '2005-04-02' });
    expect(early.status).toBe(409);
    expect(early.body.message).toBe(
      `PAY-${String(byBoss.code).padStart(4, '0')} has not been approved for payment yet.`,
    );
    const batched = await post(accounts, '/payroll-disbursements/batch', {
      reference: 'X',
      paidOn: '2005-04-02',
      payslipIds: [byBoss.id],
    });
    expect(batched.status).toBe(409);
    expect(
      await prisma.payslipDisbursement.count({
        where: { payslipId: { in: [byBoss.id, byAccounts.id] } },
      }),
    ).toBe(0);

    const bad = await post(accounts, '/payroll-disbursements/approve', {
      month: 'nope',
    });
    expect(bad.status).toBe(400);

    // Accounts approves what it did not run, and is told about the one it did.
    const first = await post(accounts, '/payroll-disbursements/approve', {
      month: '2005-04',
    });
    expect(first.status).toBe(200);
    expect(first.body.needOtherApprover).toBeGreaterThanOrEqual(1);
    expect(await row(byBoss.id)).toMatchObject({
      approvedBy: { id: accounts.id },
      canApprove: false,
    });
    expect((await row(byBoss.id))?.approvedAt).toEqual(expect.any(String));
    expect(await row(byAccounts.id)).toMatchObject({ approvedAt: null });
    expect((await pay(byBoss.id, { paidOn: '2005-04-02' })).status).toBe(201);
    expect((await pay(byAccounts.id, { paidOn: '2005-04-02' })).status).toBe(
      409,
    );

    // The Owner approves the rest, including a payslip they ran themselves; approving again changes nothing.
    const second = await post(boss, '/payroll-disbursements/approve', {
      month: '2005-04',
    });
    expect(second.body).toMatchObject({ needOtherApprover: 0 });
    expect(second.body.approved).toBeGreaterThanOrEqual(1);
    expect(
      (await post(boss, '/payroll-disbursements/approve', { month: '2005-04' }))
        .body,
    ).toEqual({ approved: 0, needOtherApprover: 0 });
    expect(await row(byAccounts.id)).toMatchObject({
      approvedBy: { id: boss.id },
    });
    expect((await pay(byAccounts.id, { paidOn: '2005-04-02' })).status).toBe(
      201,
    );
    // One audit event per approved payslip.
    expect(
      await prisma.payslipApprovalEvent.count({
        where: { payslipId: { in: [byBoss.id, byAccounts.id] } },
      }),
    ).toBe(2);
    const totals = (
      await get(boss, '/payroll-disbursements/reconciliation?month=2005-04')
    ).body.totals;
    expect(totals.unapprovedCount).toBe(0);
  });

  it('approves one payslip or a selection, and revokes with a reason until money is paid', async () => {
    const month = new Date('2005-06-01T00:00:00.000Z');
    const unapproved = { approvedAt: null, approvedById: null };
    const a = await payslip(month, unapproved);
    const b = await payslip(month, unapproved);
    const c = await payslip(month, unapproved);
    const state = async (id: string) =>
      prisma.payslip.findUniqueOrThrow({
        where: { id },
        select: { approvedAt: true, approvedById: true },
      });
    const revoke = (ids: string[], reason = 'Wrong deductions') =>
      post(accounts, '/payroll-disbursements/revoke-approval', {
        payslipIds: ids,
        reason,
      });

    // Only the named payslips are approved.
    const one = await post(accounts, '/payroll-disbursements/approve', {
      payslipIds: [a.id, b.id],
    });
    expect(one.body).toEqual({ approved: 2, needOtherApprover: 0 });
    expect((await state(a.id)).approvedById).toBe(accounts.id);
    expect((await state(c.id)).approvedAt).toBeNull();
    expect(
      (await post(accounts, '/payroll-disbursements/approve', {})).status,
    ).toBe(400);
    expect(
      (
        await post(accounts, '/payroll-disbursements/approve', {
          payslipIds: ['nope'],
        })
      ).status,
    ).toBe(400);

    // A reason is required; an unapproved payslip and an unknown id are refused and nothing changes.
    expect((await revoke([a.id], '  ')).status).toBe(400);
    expect((await revoke([c.id])).status).toBe(409);
    expect((await revoke([a.id, randomUUID()])).status).toBe(404);
    expect((await state(a.id)).approvedAt).not.toBeNull();

    // After a bank payment the approval is final, and a mixed selection revokes nothing.
    expect((await pay(b.id, { paidOn: '2005-06-02' })).status).toBe(201);
    const refused = await revoke([a.id, b.id]);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain('bank payment');
    expect((await state(a.id)).approvedAt).not.toBeNull();

    // An unpaid one is revoked: back to awaiting approval, a REVOKED audit row with the reason, payment refused again.
    const done = await revoke([a.id]);
    expect(done.status).toBe(200);
    expect(done.body).toEqual({ revoked: 1 });
    expect(await state(a.id)).toEqual({ approvedAt: null, approvedById: null });
    expect(
      await prisma.payslipApprovalEvent.findFirst({
        where: { payslipId: a.id, kind: 'REVOKED' },
        select: { reason: true, byId: true },
      }),
    ).toEqual({ reason: 'Wrong deductions', byId: accounts.id });
    expect((await pay(a.id, { paidOn: '2005-06-02' })).status).toBe(409);
    const rows = (
      await get(
        accounts,
        '/payroll-disbursements/reconciliation?month=2005-06&pageSize=100',
      )
    ).body.items as { id: string; canRevoke: boolean; canApprove: boolean }[];
    expect(rows.find((r) => r.id === a.id)).toMatchObject({
      canRevoke: false,
      canApprove: true,
    });
    expect(rows.find((r) => r.id === b.id)).toMatchObject({ canRevoke: false });

    // Approving again after a revoke works; roles outside Owner and Accounts get 403.
    expect(
      (
        await post(accounts, '/payroll-disbursements/approve', {
          payslipIds: [a.id],
        })
      ).body.approved,
    ).toBe(1);
    const outsider = await createDeepa('MANAGER');
    expect(
      (
        await post(outsider, '/payroll-disbursements/revoke-approval', {
          payslipIds: [a.id],
          reason: 'x',
        })
      ).status,
    ).toBe(403);
  });

  it('compares references without case or spaces', async () => {
    const slip = await payslip();
    const first = await pay(slip.id, {
      amountPaise: 100,
      reference: '  utr-case-1 ',
    });
    expect(first.status).toBe(201);
    expect(first.body.reference).toBe('UTR-CASE-1');
    const again = await pay(slip.id, {
      amountPaise: 100,
      reference: 'UTR-case-1',
    });
    expect(again.status).toBe(409);
  });

  it('treats a payslip with no net pay as paid and passes it by in a batch', async () => {
    const zero = await payslip(MONTH_DATE, {
      grossPaise: 100,
      earningsPaise: 0,
      unpaidLeavePaise: 0,
      deductionsPaise: 100,
      disbursementState: 'PAID',
    });
    const owed = await payslip();
    const res = await post(accounts, '/payroll-disbursements/batch', {
      reference: 'UTR-ZERO',
      paidOn: '2005-02-10',
      payslipIds: [zero.id, owed.id],
    });
    expect(res.status).toBe(200);
    expect(
      res.body.items.map((i: { payslipId: string }) => i.payslipId),
    ).toEqual([owed.id]);
    expect(await rowOf(zero.id)).toMatchObject({
      netPaise: 0,
      balancePaise: 0,
      state: 'PAID',
      exception: null,
    });
    // Nothing can be recorded against it.
    expect(
      (await pay(zero.id, { amountPaise: 1, paidOn: '2005-02-10' })).status,
    ).toBe(400);
  });

  it('refuses a date before the payslip month', async () => {
    const slip = await payslip();
    const early = await pay(slip.id, { paidOn: '2005-01-31' });
    expect(early.status).toBe(400);
    expect(early.body.message).toBe(
      "The date can't be before the month this payslip is for.",
    );
    const batch = await post(accounts, '/payroll-disbursements/batch', {
      reference: 'UTR-EARLY',
      paidOn: '2005-01-31',
      payslipIds: [slip.id],
    });
    expect(batch.status).toBe(400);
    expect((await pay(slip.id, { paidOn: '2005-02-01' })).status).toBe(201);
  });

  it('keeps the database rule: paid never passes the net', async () => {
    const slip = await payslip();
    await expect(
      prisma.payslip.update({
        where: { id: slip.id },
        data: { disbursedPaise: NET + 1, disbursementState: 'PAID' },
      }),
    ).rejects.toThrow();
  });
});
