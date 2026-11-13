import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { EmployeeIdentityService } from '../employees/employee-identity.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PAYROLL_RUN_MAX } from '../payroll/payroll.service.js';
import { PayrollDisbursementsService } from './payroll-disbursements.service.js';

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const CALLER = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role: 'ACCOUNTS' as const,
  reportsToId: null,
};
const MONTH = new Date('2020-01-01T00:00:00Z');
const PAID_ON = '2020-02-05';

function locked(over: Record<string, unknown> = {}) {
  return {
    code: 7,
    grossPaise: 10_000,
    earningsPaise: 0,
    unpaidLeavePaise: 0,
    deductionsPaise: 0,
    disbursedPaise: 0,
    month: MONTH,
    approvedAt: new Date('2020-01-31T00:00:00Z'),
    ...over,
  };
}

function disbursementRow(over: Record<string, unknown> = {}) {
  return {
    id: 'd1',
    payslipId: 'ps1',
    status: 'PAID',
    amountPaise: 10_000,
    reference: 'UTR1',
    paidOn: new Date(`${PAID_ON}T00:00:00Z`),
    failureReason: null,
    reverseReason: null,
    reversedAt: null,
    createdAt: new Date('2026-11-13T01:00:00Z'),
    recordedBy: { id: ME, name: 'Priya' },
    reversedBy: null,
    ...over,
  };
}

function setup(requireSecond = false) {
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([locked()]),
    $transaction: vi.fn(),
    payslip: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      count: vi.fn().mockResolvedValue(1),
      aggregate: vi.fn(),
      groupBy: vi.fn(),
      update: vi.fn().mockResolvedValue({ id: 'ps1' }),
      updateManyAndReturn: vi.fn(),
    },
    payslipDisbursement: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn(),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue(disbursementRow()),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      groupBy: vi.fn().mockResolvedValue([]),
      findUniqueOrThrow: vi
        .fn()
        .mockResolvedValue(
          disbursementRow({ status: 'REVERSED', reversedAt: new Date() }),
        ),
    },
    payslipDisbursementEvent: { create: vi.fn() },
    payslipApprovalEvent: { createMany: vi.fn() },
    employeeIdentity: { findMany: vi.fn().mockResolvedValue([]) },
    user: { findMany: vi.fn().mockResolvedValue([{ id: 'boss' }]) },
    notification: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
  db.$transaction.mockImplementation(
    async (arg: ((tx: typeof db) => unknown) | Promise<unknown>[]) =>
      typeof arg === 'function' ? arg(db) : Promise.all(arg),
  );
  const identity = { revealPayees: vi.fn().mockResolvedValue(new Map()) };
  const settings = { get: vi.fn().mockResolvedValue(requireSecond) };
  const service = new PayrollDisbursementsService(
    db as unknown as PrismaService,
    identity as unknown as EmployeeIdentityService,
    settings as unknown as AppSettingsService,
  );
  return { db, identity, settings, service };
}

type Ctx = ReturnType<typeof setup>;

const PAID_DTO = {
  payslipId: 'ps1',
  outcome: 'PAID',
  amountPaise: 10_000,
  reference: 'UTR1',
  paidOn: PAID_ON,
} as never;

describe('PayrollDisbursementsService.record', () => {
  it('refuses a day in the future before reading anything', async () => {
    const { db, service } = setup();
    await expect(
      service.record(CALLER, {
        ...(PAID_DTO as object),
        paidOn: '2999-01-01',
      } as never),
    ).rejects.toThrow(/future/);
    expect(db.payslip.count).not.toHaveBeenCalled();
  });

  it('needs a reason for a failed payment and refuses one for a paid payment', async () => {
    const { service } = setup();
    await expect(
      service.record(CALLER, {
        ...(PAID_DTO as object),
        outcome: 'FAILED',
      } as never),
    ).rejects.toThrow(/reason for the failure/);
    await expect(
      service.record(CALLER, { ...(PAID_DTO as object), reason: 'x' } as never),
    ).rejects.toThrow(/only for a failed/);
  });

  it('is 404 when the payslip is not in the caller scope', async () => {
    const { db, service } = setup();
    db.payslip.count.mockResolvedValue(0);
    await expect(service.record(CALLER, PAID_DTO)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('is 404 when the locked payslip is gone or voided', async () => {
    const { db, service } = setup();
    db.$queryRaw.mockResolvedValue([]);
    await expect(service.record(CALLER, PAID_DTO)).rejects.toThrow(
      /payslip was not found/,
    );
  });

  it('refuses an unapproved payslip and a date before its month', async () => {
    const a = setup();
    a.db.$queryRaw.mockResolvedValue([locked({ approvedAt: null })]);
    await expect(a.service.record(CALLER, PAID_DTO)).rejects.toThrow(
      /PAY-0007 has not been approved/,
    );
    const b = setup();
    await expect(
      b.service.record(CALLER, {
        ...(PAID_DTO as object),
        paidOn: '2019-12-31',
      } as never),
    ).rejects.toThrow(/before the month/);
  });

  it('refuses an amount above net pay, and a paid amount above what is still owed', async () => {
    const a = setup();
    await expect(
      a.service.record(CALLER, {
        ...(PAID_DTO as object),
        amountPaise: 10_001,
      } as never),
    ).rejects.toThrow(/more than this payslip's net pay/);
    const b = setup();
    b.db.$queryRaw.mockResolvedValue([locked({ disbursedPaise: 6_000 })]);
    await expect(
      b.service.record(CALLER, {
        ...(PAID_DTO as object),
        amountPaise: 5_000,
      } as never),
    ).rejects.toThrow(ConflictException);
  });

  it('records a part payment, writes its audit event and settles the payslip as PART_PAID', async () => {
    const { db, service } = setup();
    db.payslipDisbursement.groupBy.mockResolvedValue([
      { status: 'PAID', _sum: { amountPaise: 4_000 }, _count: { _all: 1 } },
    ]);
    const out = await service.record(CALLER, {
      ...(PAID_DTO as object),
      amountPaise: 4_000,
    } as never);
    expect(out).toMatchObject({ id: 'd1', paidOn: PAID_ON });
    expect(db.payslipDisbursement.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          recordedById: ME,
          failureReason: null,
          events: { create: { toStatus: 'PAID', note: null, byId: ME } },
        }),
      }),
    );
    expect(db.payslip.update).toHaveBeenCalledWith({
      where: { id: 'ps1' },
      data: {
        disbursedPaise: 4_000,
        disbursementState: 'PART_PAID',
        failedDisbursements: 0,
        reversedDisbursements: 0,
      },
      select: { id: true },
    });
    expect(db.notification.createMany).not.toHaveBeenCalled();
  });

  it('refuses the same reference twice for the same outcome', async () => {
    const { db, service } = setup();
    db.payslipDisbursement.count.mockResolvedValue(1);
    await expect(service.record(CALLER, PAID_DTO)).rejects.toThrow(
      /already recorded/,
    );
    expect(db.payslipDisbursement.create).not.toHaveBeenCalled();
  });

  it('tells the Owner and Accounts of a failed payment by name and code, never the amount', async () => {
    const { db, service } = setup();
    db.payslipDisbursement.create.mockResolvedValue(
      disbursementRow({ status: 'FAILED', failureReason: 'Closed account' }),
    );
    db.payslip.findUniqueOrThrow.mockResolvedValue({
      code: 7,
      month: MONTH,
      archivedAt: null,
      user: { name: 'Deepa' },
    });
    await service.record(CALLER, {
      ...(PAID_DTO as object),
      outcome: 'FAILED',
      reason: 'Closed account',
    } as never);
    const rows = (
      db.notification.createMany.mock.calls[0]![0] as {
        data: { kind: string; message: string; userId: string }[];
      }
    ).data;
    expect(rows[0]).toMatchObject({
      userId: 'boss',
      kind: 'DISBURSEMENT_FAILED',
    });
    expect(rows[0]!.message).toBe(
      'The salary payment for Deepa (PAY-0007, 2020-01) failed. It needs to be paid again.',
    );
    expect(rows[0]!.message).not.toMatch(/10,000|\d{3},\d{3}/);
    expect(db.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: { not: ME } }),
      }),
    );
  });

  it('never fails the payment when the notice cannot be written, and drops "paid again" for a voided payslip', async () => {
    const a = setup();
    a.db.payslipDisbursement.create.mockResolvedValue(
      disbursementRow({ status: 'FAILED', failureReason: 'x' }),
    );
    a.db.payslip.findUniqueOrThrow.mockRejectedValue(new Error('gone'));
    await expect(
      a.service.record(CALLER, {
        ...(PAID_DTO as object),
        outcome: 'FAILED',
        reason: 'x',
      } as never),
    ).resolves.toMatchObject({ status: 'FAILED' });

    const b = setup();
    b.db.payslipDisbursement.create.mockResolvedValue(
      disbursementRow({ status: 'FAILED', failureReason: 'x' }),
    );
    b.db.payslip.findUniqueOrThrow.mockResolvedValue({
      code: 7,
      month: MONTH,
      archivedAt: new Date(),
      user: { name: 'Deepa' },
    });
    await b.service.record(CALLER, {
      ...(PAID_DTO as object),
      outcome: 'FAILED',
      reason: 'x',
    } as never);
    const rows = (
      b.db.notification.createMany.mock.calls[0]![0] as {
        data: { message: string }[];
      }
    ).data;
    expect(rows[0]!.message).not.toContain('paid again');
  });
});

describe('PayrollDisbursementsService.batch', () => {
  it('pays each payslip what is still owed, in id order, under one reference', async () => {
    const { db, service } = setup();
    db.payslip.count.mockResolvedValue(2);
    db.$queryRaw
      .mockResolvedValueOnce([locked({ disbursedPaise: 2_000 })])
      .mockResolvedValueOnce([locked({ code: 8 })]);
    const out = await service.batch(CALLER, {
      payslipIds: ['b', 'a'],
      reference: 'FILE1',
      paidOn: PAID_ON,
    } as never);
    expect(out.items).toHaveLength(2);
    const amounts = db.payslipDisbursement.create.mock.calls.map(
      (c) =>
        (c[0] as { data: { payslipId: string; amountPaise: number } }).data,
    );
    expect(amounts).toEqual([
      expect.objectContaining({ payslipId: 'a', amountPaise: 8_000 }),
      expect.objectContaining({ payslipId: 'b', amountPaise: 10_000 }),
    ]);
  });

  it('passes by a payslip with no net pay and refuses one already paid in full', async () => {
    const a = setup();
    a.db.$queryRaw.mockResolvedValue([locked({ grossPaise: 0 })]);
    await expect(
      a.service.batch(CALLER, {
        payslipIds: ['a'],
        reference: 'F',
        paidOn: PAID_ON,
      } as never),
    ).resolves.toEqual({ items: [] });
    const b = setup();
    b.db.$queryRaw.mockResolvedValue([locked({ disbursedPaise: 10_000 })]);
    await expect(
      b.service.batch(CALLER, {
        payslipIds: ['a'],
        reference: 'F',
        paidOn: PAID_ON,
      } as never),
    ).rejects.toThrow(/PAY-0007 is already paid in full/);
  });

  it('is 404 when any payslip is outside the scope', async () => {
    const { db, service } = setup();
    db.payslip.count.mockResolvedValue(1);
    await expect(
      service.batch(CALLER, {
        payslipIds: ['a', 'b'],
        reference: 'F',
        paidOn: PAID_ON,
      } as never),
    ).rejects.toThrow(NotFoundException);
  });
});

describe('PayrollDisbursementsService.reverse', () => {
  it('is 404 for a payment outside the scope', async () => {
    const { db, service } = setup();
    db.payslipDisbursement.findFirst.mockResolvedValue(null);
    await expect(
      service.reverse(CALLER, 'd1', { reason: 'r' } as never),
    ).rejects.toThrow(/payment was not found/);
  });

  it('reverses a paid payment, logs it, settles and notifies', async () => {
    const { db, service } = setup();
    db.payslipDisbursement.findFirst.mockResolvedValue({ payslipId: 'ps1' });
    db.payslip.findUniqueOrThrow.mockResolvedValue({
      code: 7,
      month: MONTH,
      archivedAt: null,
      user: { name: 'Deepa' },
    });
    db.payslipDisbursement.groupBy.mockResolvedValue([
      {
        status: 'REVERSED',
        _sum: { amountPaise: 10_000 },
        _count: { _all: 1 },
      },
    ]);
    const out = await service.reverse(CALLER, 'd1', {
      reason: 'Bank returned',
    } as never);
    expect(out.status).toBe('REVERSED');
    expect(db.payslipDisbursementEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          toStatus: 'REVERSED',
          note: 'Bank returned',
          byId: ME,
        }),
      }),
    );
    expect(db.payslip.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          disbursedPaise: 0,
          disbursementState: 'PENDING',
          reversedDisbursements: 1,
        }),
      }),
    );
    expect(
      (
        db.notification.createMany.mock.calls[0]![0] as {
          data: { kind: string }[];
        }
      ).data[0]!.kind,
    ).toBe('DISBURSEMENT_REVERSED');
  });

  it('is 409 when the payment is no longer paid (a second reversal)', async () => {
    const { db, service } = setup();
    db.payslipDisbursement.findFirst.mockResolvedValue({ payslipId: 'ps1' });
    db.payslipDisbursement.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.reverse(CALLER, 'd1', { reason: 'r' } as never),
    ).rejects.toThrow(/Only a paid payment/);
  });
});

describe('PayrollDisbursementsService.list', () => {
  it('is 404 for a payslip out of scope and pages the payments otherwise', async () => {
    const a = setup();
    a.db.payslip.findFirst.mockResolvedValue(null);
    await expect(
      a.service.list(CALLER, {
        payslipId: 'ps1',
        page: 1,
        pageSize: 10,
      } as never),
    ).rejects.toThrow(NotFoundException);
    const b = setup();
    b.db.payslip.findFirst.mockResolvedValue({ id: 'ps1' });
    b.db.payslipDisbursement.findMany.mockResolvedValue([
      disbursementRow(),
      disbursementRow({
        id: 'd2',
        status: 'REVERSED',
        reversedAt: new Date('2026-11-13T02:00:00Z'),
      }),
    ]);
    b.db.payslipDisbursement.count.mockResolvedValue(2);
    const page = await b.service.list(CALLER, {
      payslipId: 'ps1',
      page: 1,
      pageSize: 10,
    } as never);
    expect(page.total).toBe(2);
    expect(page.items[1]!.reversedAt).toBe('2026-11-13T02:00:00.000Z');
  });
});

describe('PayrollDisbursementsService.approve and revoke', () => {
  function approvable(
    db: Ctx['db'],
    ids: { id: string; generatedById: string }[],
  ) {
    db.payslip.findMany.mockResolvedValue(ids);
    db.payslip.updateManyAndReturn.mockImplementation(
      async (args: { where: { id: { in: string[] } } }) =>
        args.where.id.in.map((id) => ({ id })),
    );
  }

  it('approves the ones someone else generated and counts the caller own as needing another approver', async () => {
    const { db, service } = setup();
    approvable(db, [
      { id: 'a', generatedById: 'someone' },
      { id: 'b', generatedById: ME },
    ]);
    const out = await service.approve(CALLER, { month: '2020-01' } as never);
    expect(out).toEqual({ approved: 1, needOtherApprover: 1 });
    expect(db.payslipApprovalEvent.createMany).toHaveBeenCalledWith({
      data: [{ payslipId: 'a', byId: ME }],
    });
  });

  it('lets the Owner approve own payslips unless the agency needs a second approver', async () => {
    const owner = { ...CALLER, role: 'BOSS' as const };
    const free = setup(false);
    approvable(free.db, [{ id: 'a', generatedById: ME }]);
    await expect(
      free.service.approve(owner, { payslipIds: ['a'] } as never),
    ).resolves.toEqual({
      approved: 1,
      needOtherApprover: 0,
    });
    const strict = setup(true);
    approvable(strict.db, [{ id: 'a', generatedById: ME }]);
    await expect(
      strict.service.approve(owner, { payslipIds: ['a'] } as never),
    ).resolves.toEqual({
      approved: 0,
      needOtherApprover: 1,
    });
  });

  it('needs a month or payslips', async () => {
    const { service } = setup();
    await expect(service.approve(CALLER, {} as never)).rejects.toThrow(
      /Choose a month or some payslips/,
    );
  });

  it('revoke is 404 when a payslip is not visible', async () => {
    const { db, service } = setup();
    db.payslip.findMany.mockResolvedValue([{ id: 'a' }]);
    await expect(
      service.revoke(CALLER, { payslipIds: ['a', 'b'], reason: 'r' } as never),
    ).rejects.toThrow(/Payslip not found/);
  });

  it('revoke is 409 for an unapproved payslip or one with a bank payment, changing nothing', async () => {
    const a = setup();
    a.db.payslip.findMany.mockResolvedValue([{ id: 'a' }]);
    a.db.$queryRaw.mockResolvedValue([locked({ approvedAt: null })]);
    await expect(
      a.service.revoke(CALLER, { payslipIds: ['a'], reason: 'r' } as never),
    ).rejects.toThrow(/not approved for payment/);
    const b = setup();
    b.db.payslip.findMany.mockResolvedValue([{ id: 'a' }]);
    b.db.payslipDisbursement.count.mockResolvedValue(1);
    await expect(
      b.service.revoke(CALLER, { payslipIds: ['a'], reason: 'r' } as never),
    ).rejects.toThrow(/can no longer be revoked/);
    expect(b.db.payslip.updateManyAndReturn).not.toHaveBeenCalled();
  });

  it('revokes with the reason on each audit row', async () => {
    const { db, service } = setup();
    db.payslip.findMany.mockResolvedValue([{ id: 'a' }]);
    db.payslip.updateManyAndReturn.mockResolvedValue([{ id: 'a' }]);
    await expect(
      service.revoke(CALLER, {
        payslipIds: ['a', 'a'],
        reason: 'Wrong month',
      } as never),
    ).resolves.toEqual({ revoked: 1 });
    expect(db.payslipApprovalEvent.createMany).toHaveBeenCalledWith({
      data: [
        { payslipId: 'a', byId: ME, kind: 'REVOKED', reason: 'Wrong month' },
      ],
    });
  });
});

describe('PayrollDisbursementsService.reconciliation', () => {
  function reconcileRow(over: Record<string, unknown> = {}) {
    return {
      id: 'ps1',
      code: 7,
      month: MONTH,
      weekStart: null,
      grossPaise: 10_000,
      earningsPaise: 0,
      unpaidLeavePaise: 0,
      deductionsPaise: 0,
      disbursedPaise: 0,
      disbursementState: 'PENDING',
      approvedAt: null,
      generatedById: 'other',
      approvedBy: null,
      failedDisbursements: 0,
      reversedDisbursements: 0,
      user: { id: 'u1', name: 'Deepa' },
      ...over,
    };
  }

  function prime(db: Ctx['db'], rows: unknown[]) {
    db.payslip.findMany.mockResolvedValue(rows);
    db.payslip.count
      .mockResolvedValueOnce(rows.length)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(2);
    db.payslip.aggregate.mockResolvedValue({
      _sum: {
        grossPaise: 30_000,
        earningsPaise: 0,
        unpaidLeavePaise: 0,
        deductionsPaise: 0,
        disbursedPaise: 12_000,
      },
    });
    db.payslip.groupBy.mockResolvedValue([
      { disbursementState: 'PENDING', _count: { _all: 2 } },
      { disbursementState: 'PART_PAID', _count: { _all: 1 } },
    ]);
  }

  it('builds rows with approve and revoke flags and totals over every match', async () => {
    const { db, service } = setup();
    prime(db, [
      reconcileRow(),
      reconcileRow({
        id: 'ps2',
        code: 8,
        approvedAt: new Date('2020-01-31T00:00:00Z'),
        approvedBy: { id: 'x', name: 'Boss' },
        disbursementState: 'PART_PAID',
        disbursedPaise: 4_000,
      }),
      reconcileRow({
        id: 'ps3',
        code: 9,
        generatedById: ME,
      }),
      reconcileRow({
        id: 'ps4',
        code: 10,
        approvedAt: new Date('2020-01-31T00:00:00Z'),
        failedDisbursements: 1,
      }),
    ]);
    const page = await service.reconciliation(CALLER, {
      month: '2020-01',
      page: 1,
      pageSize: 10,
      q: 'dee',
      state: 'PENDING',
      exceptionsOnly: true,
    } as never);
    expect(page.items[0]).toMatchObject({
      canApprove: true,
      canRevoke: false,
      balancePaise: 10_000,
      month: '2020-01',
    });
    expect(page.items[1]).toMatchObject({
      canApprove: false,
      canRevoke: false,
      balancePaise: 6_000,
    });
    expect(page.items[2]!.canApprove).toBe(false);
    expect(page.items[3]).toMatchObject({ canRevoke: false });
    expect(page.totals).toMatchObject({
      duePaise: 30_000,
      disbursedPaise: 12_000,
      balancePaise: 18_000,
      pendingCount: 2,
      partPaidCount: 1,
      paidCount: 0,
      exceptionCount: 1,
      unapprovedCount: 2,
    });
  });

  it('lets an approved untouched payslip be revoked', async () => {
    const { db, service } = setup();
    prime(db, [reconcileRow({ approvedAt: new Date('2020-01-31T00:00:00Z') })]);
    const page = await service.reconciliation(CALLER, {
      month: '2020-01',
      page: 1,
      pageSize: 10,
    } as never);
    expect(page.items[0]!.canRevoke).toBe(true);
  });

  it('reads empty sums as zero', async () => {
    const { db, service } = setup();
    db.payslip.findMany.mockResolvedValue([]);
    db.payslip.count.mockResolvedValue(0);
    db.payslip.aggregate.mockResolvedValue({ _sum: {} });
    db.payslip.groupBy.mockResolvedValue([]);
    const page = await service.reconciliation(CALLER, {
      month: '2020-01',
      page: 1,
      pageSize: 10,
    } as never);
    expect(page.totals).toMatchObject({
      duePaise: 0,
      balancePaise: 0,
      paidCount: 0,
    });
  });

  it('exports a month as a named CSV', async () => {
    const { db, service } = setup();
    prime(db, [reconcileRow()]);
    const file = await service.reconciliationExport(CALLER, {
      month: '2020-01',
    } as never);
    expect(file.fileName).toBe('disbursement-reconciliation-2020-01.csv');
  });
});

describe('PayrollDisbursementsService bank file', () => {
  function payable(over: Record<string, unknown> = {}) {
    return {
      code: 7,
      month: MONTH,
      grossPaise: 10_000,
      earningsPaise: 0,
      unpaidLeavePaise: 0,
      deductionsPaise: 0,
      disbursedPaise: 0,
      user: { id: 'u1', name: 'Deepa' },
      ...over,
    };
  }

  it('previews who is in the file and who is left out for missing bank details, skipping paid-up rows', async () => {
    const { db, service } = setup();
    db.payslip.findMany.mockResolvedValue([
      payable(),
      payable({
        code: 8,
        user: { id: 'u2', name: 'Meera' },
        disbursedPaise: 3_000,
      }),
      payable({ code: 9, user: { id: 'u3', name: 'No Bank' } }),
      payable({
        code: 10,
        user: { id: 'u4', name: 'Done' },
        disbursedPaise: 10_000,
      }),
    ]);
    db.employeeIdentity.findMany.mockResolvedValue([
      { userId: 'u1' },
      { userId: 'u2' },
    ]);
    db.payslip.count.mockResolvedValue(3);
    await expect(service.bankFilePreview(CALLER, '2020-01')).resolves.toEqual({
      month: '2020-01',
      count: 2,
      totalPaise: 17_000,
      missingBankDetails: [{ code: 9, employee: 'No Bank' }],
      notApprovedCount: 3,
    });
  });

  it('refuses a month with too many payslips for one file', async () => {
    const { db, service } = setup();
    db.payslip.findMany.mockResolvedValue(
      Array.from({ length: PAYROLL_RUN_MAX + 1 }, () => payable()),
    );
    await expect(service.bankFilePreview(CALLER, '2020-01')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('is 409 when nobody has bank details and a balance', async () => {
    const { db, service } = setup();
    db.payslip.findMany.mockResolvedValue([payable()]);
    await expect(service.bankFile(CALLER, '2020-01')).rejects.toThrow(
      /No approved payslip/,
    );
  });

  it('writes the file with the balance, using the account holder name when there is one', async () => {
    const { db, identity, service } = setup();
    db.payslip.findMany.mockResolvedValue([
      payable({ disbursedPaise: 2_500 }),
      payable({ code: 8, user: { id: 'u2', name: 'No Details' } }),
    ]);
    identity.revealPayees.mockResolvedValue(
      new Map([
        [
          'u1',
          {
            accountHolderName: 'Deepa K',
            bankName: 'HDFC',
            ifsc: 'HDFC0001234',
            accountNumber: '0012345678',
          },
        ],
      ]),
    );
    const file = await service.bankFile(CALLER, '2020-01', 'GENERIC');
    expect(file.fileName).toContain('2020-01');
    expect(file.csv).toContain('Deepa K');
    expect(file.csv).toContain('75.00');
    expect(file.csv).not.toContain('No Details');
    expect(identity.revealPayees).toHaveBeenCalledWith(CALLER, ['u1', 'u2']);
  });
});

describe('PayrollDisbursementsService statement import', () => {
  const HEAD = 'Reference,Date,Amount,Narration';
  const file = (...rows: string[]) => ({
    buffer: Buffer.from([HEAD, ...rows].join('\n')),
    originalname: 'statement.csv',
    mimetype: 'text/csv',
    size: 10,
  });
  const richFile = (...rows: string[]) => ({
    buffer: Buffer.from(
      [`${HEAD},Status,Original Reference,Reason`, ...rows].join('\n'),
    ),
    originalname: 'statement.csv',
    mimetype: 'text/csv',
    size: 10,
  });

  function withPayslip(db: Ctx['db'], over: Record<string, unknown> = {}) {
    db.payslip.findFirst.mockResolvedValue({
      id: 'ps1',
      user: { name: 'Deepa' },
    });
    db.payslip.findUniqueOrThrow.mockResolvedValue(locked(over));
    db.$queryRaw.mockResolvedValue([locked(over)]);
  }

  it('needs a file and says what is wrong with an unreadable one', async () => {
    const { service } = setup();
    await expect(service.statementPreview(CALLER, undefined)).rejects.toThrow(
      /Choose a CSV or Excel file/,
    );
    await expect(
      service.statementPreview(CALLER, {
        ...file(),
        buffer: Buffer.from(''),
      } as never),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.statementPreview(CALLER, {
        ...file(),
        buffer: Buffer.from('Foo\nbar'),
      } as never),
    ).rejects.toThrow(/needs these columns/);
  });

  it('matches a line to its payslip without writing anything in a dry run', async () => {
    const { db, service } = setup();
    withPayslip(db);
    const out = await service.statementPreview(
      CALLER,
      file('UTR1,05/02/2020,100.00,Salary PAY-0007') as never,
    );
    expect(out).toMatchObject({
      dryRun: true,
      matchedCount: 1,
      matchedPaise: 10_000,
      errorCount: 0,
    });
    expect(out.lines[0]).toMatchObject({
      outcome: 'MATCHED',
      employee: 'Deepa',
    });
    expect(db.payslipDisbursement.create).not.toHaveBeenCalled();
  });

  it('does not let two lines claim the same balance in one dry run', async () => {
    const { db, service } = setup();
    withPayslip(db);
    const out = await service.statementPreview(
      CALLER,
      file(
        'UTR1,05/02/2020,100.00,PAY-0007',
        'UTR2,05/02/2020,100.00,PAY-0007',
      ) as never,
    );
    expect(out.matchedCount).toBe(1);
    expect(out.lines[1]).toMatchObject({ outcome: 'ERROR' });
    expect(out.lines[1]!.message).toMatch(/already paid in full/);
  });

  it('lists a repeated reference, an unreadable line and a missing payslip as errors', async () => {
    const { db, service } = setup();
    db.payslip.findFirst.mockResolvedValue(null);
    const out = await service.statementPreview(
      CALLER,
      file(
        'UTR1,05/02/2020,100.00,PAY-0007',
        'UTR1,05/02/2020,100.00,PAY-0007',
        'UTR3,05/02/2020,100.00,no code here',
      ) as never,
    );
    expect(out.errorCount).toBe(3);
    expect(out.lines[0]!.message).toBe(
      'There is no payslip PAY-0007 in force.',
    );
    expect(out.lines[1]!.message).toMatch(/repeated for the same payslip/);
    expect(out.lines[2]!.message).toMatch(/No payslip code/);
  });

  it('reports a wrong amount with both figures', async () => {
    const { db, service } = setup();
    withPayslip(db);
    const out = await service.statementPreview(
      CALLER,
      file('UTR1,05/02/2020,60.00,PAY-0007') as never,
    );
    expect(out.lines[0]!.message).toMatch(/60.* but .*100.* is owed/);
  });

  it('says a reference already recorded is skipped, with the reason for each earlier status', async () => {
    for (const [status, text] of [
      ['PAID', /already recorded/],
      ['FAILED', /failed payment/],
      ['REVERSED', /then reversed/],
    ] as const) {
      const { db, service } = setup();
      withPayslip(db);
      db.payslipDisbursement.findFirst.mockResolvedValue({ status });
      const out = await service.statementPreview(
        CALLER,
        file('UTR1,05/02/2020,100.00,PAY-0007') as never,
      );
      expect(out.alreadyRecordedCount).toBe(1);
      expect(out.lines[0]!.message).toMatch(text);
    }
  });

  it('records the line for real inside a locked transaction', async () => {
    const { db, service } = setup();
    withPayslip(db);
    db.payslipDisbursement.groupBy.mockResolvedValue([
      { status: 'PAID', _sum: { amountPaise: 10_000 }, _count: { _all: 1 } },
    ]);
    const out = await service.statementImport(
      CALLER,
      file('UTR1,05/02/2020,100.00,PAY-0007') as never,
    );
    expect(out).toMatchObject({ dryRun: false, matchedCount: 1 });
    expect(out.lines[0]!.outcome).toBe('RECORDED');
    expect(db.payslipDisbursement.create).toHaveBeenCalledTimes(1);
    expect(db.payslip.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ disbursementState: 'PAID' }),
      }),
    );
  });

  it('records a refused payment as FAILED with the bank reason and raises the notice', async () => {
    const { db, service } = setup();
    withPayslip(db);
    db.payslipDisbursement.create.mockResolvedValue(
      disbursementRow({ status: 'FAILED', failureReason: 'Closed' }),
    );
    db.payslip.findUniqueOrThrow.mockResolvedValue({
      ...locked(),
      archivedAt: null,
      user: { name: 'Deepa' },
    });
    const out = await service.statementImport(
      CALLER,
      richFile('UTR1,05/02/2020,100.00,PAY-0007,Failed,,Closed') as never,
    );
    expect(out).toMatchObject({ failedCount: 1, matchedPaise: 0 });
    expect(db.notification.createMany).toHaveBeenCalled();
  });

  it('refuses a refused-payment line above net pay', async () => {
    const { db, service } = setup();
    withPayslip(db);
    const out = await service.statementPreview(
      CALLER,
      richFile('UTR1,05/02/2020,999.00,PAY-0007,Failed,,Closed') as never,
    );
    expect(out.lines[0]!.message).toMatch(/more than this payslip's net pay/);
  });

  it('takes back a payment named by the original reference, for the same amount only', async () => {
    const row = 'UTR9,05/02/2020,100.00,PAY-0007,Returned,UTR1,Account closed';
    const real = setup();
    withPayslip(real.db);
    real.db.payslipDisbursement.findFirst.mockResolvedValue({
      id: 'd1',
      status: 'PAID',
      amountPaise: 10_000,
    });
    real.db.payslip.findUniqueOrThrow.mockResolvedValue({
      ...locked(),
      archivedAt: null,
      user: { name: 'Deepa' },
    });
    const out = await real.service.statementImport(
      CALLER,
      richFile(row) as never,
    );
    expect(out).toMatchObject({ returnedCount: 1 });
    expect(real.db.payslipDisbursementEvent.create).toHaveBeenCalled();

    const part = setup();
    withPayslip(part.db);
    part.db.payslipDisbursement.findFirst.mockResolvedValue({
      id: 'd1',
      status: 'PAID',
      amountPaise: 5_000,
    });
    const partial = await part.service.statementPreview(
      CALLER,
      richFile(row) as never,
    );
    expect(partial.lines[0]!.message).toMatch(
      /Reverse it by hand if only part came back/,
    );

    const again = setup();
    withPayslip(again.db);
    again.db.payslipDisbursement.findFirst.mockResolvedValue({
      id: 'd1',
      status: 'REVERSED',
      amountPaise: 10_000,
    });
    const done = await again.service.statementPreview(
      CALLER,
      richFile(row) as never,
    );
    expect(done.lines[0]).toMatchObject({
      outcome: 'ALREADY_RECORDED',
      message: 'This payment was already reversed.',
    });
  });

  it('finds the paid payment of an earlier line of the same file in a dry run, and 404s a return with no payment', async () => {
    const { db, service } = setup();
    withPayslip(db);
    const out = await service.statementPreview(
      CALLER,
      richFile(
        'UTR1,05/02/2020,100.00,PAY-0007,Paid,,',
        'UTR9,05/02/2020,100.00,PAY-0007,Returned,UTR1,Closed',
        'UTR8,05/02/2020,100.00,PAY-0007,Returned,UTR404,Closed',
      ) as never,
    );
    expect(out.lines[0]!.outcome).toBe('MATCHED');
    expect(out.lines[1]!.outcome).toBe('MATCHED');
    expect(out.lines[2]!.message).toMatch(
      /no paid payment with reference UTR404/,
    );
  });

  it('refuses a dry-run return whose amount differs from the earlier paid line', async () => {
    const { db, service } = setup();
    withPayslip(db);
    const out = await service.statementPreview(
      CALLER,
      richFile(
        'UTR1,05/02/2020,100.00,PAY-0007,Paid,,',
        'UTR9,05/02/2020,40.00,PAY-0007,Returned,UTR1,Closed',
      ) as never,
    );
    expect(out.lines[1]!.message).toMatch(/only part came back/);
  });

  it('keeps the report when one line hits a database error', async () => {
    const { db, service } = setup();
    db.payslip.findFirst.mockRejectedValue(new TypeError('db down'));
    const out = await service.statementPreview(
      CALLER,
      file('UTR1,05/02/2020,100.00,PAY-0007') as never,
    );
    expect(out.lines[0]).toMatchObject({ outcome: 'ERROR' });
    expect(out.lines[0]!.message).toMatch(/Upload the same file again/);
  });
});

/** A prisma whose repeatable-read batch answers: no rows on the page, `total` matches, no sums. */
function serviceWith(total: number) {
  const prisma = {
    payslip: {
      findMany: vi.fn(),
      count: vi.fn(),
      aggregate: vi.fn(),
      groupBy: vi.fn(),
    },
    $transaction: vi
      .fn()
      .mockResolvedValue([[], total, { _sum: {} }, [], 0, 0]),
  };
  const service = new PayrollDisbursementsService(
    prisma as unknown as PrismaService,
    {} as EmployeeIdentityService,
    { get: vi.fn().mockResolvedValue(false) } as unknown as AppSettingsService,
  );
  return { service, prisma };
}

describe('PayrollDisbursementsService.reconciliationExport (T-1024)', () => {
  it('refuses a month past the payroll run limit instead of cutting the file short', async () => {
    const { service } = serviceWith(PAYROLL_RUN_MAX + 1);
    await expect(
      service.reconciliationExport(CALLER, { month: '2026-10' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('writes a month at exactly the limit', async () => {
    const { service } = serviceWith(PAYROLL_RUN_MAX);
    const file = await service.reconciliationExport(CALLER, {
      month: '2026-10',
    });
    expect(file.fileName).toBe('disbursement-reconciliation-2026-10.csv');
    expect(file.csv.startsWith('\ufeffMonth,')).toBe(true);
  });
});
