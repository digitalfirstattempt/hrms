import {
  BadRequestException,
  ConflictException,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Role } from '@fa/shared';
import type { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { EmployeeIdentityService } from '../employees/employee-identity.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { UploadedImport } from '../candidate-import/candidate-import.service.js';
import { createNotifications } from '../common/create-notifications.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { formatRupees } from '../payments/rupees.js';
import { PAYROLL_RUN_MAX } from '../payroll/payroll.service.js';
import type { BatchDisbursementDto } from './dto/batch-disbursement.dto.js';
import type { RecordDisbursementDto } from './dto/record-disbursement.dto.js';
import type { ReverseDisbursementDto } from './dto/reverse-disbursement.dto.js';
import type { RevokePayslipApprovalDto } from './dto/revoke-payslip-approval.dto.js';
import { PayrollDisbursementsService } from './payroll-disbursements.service.js';

vi.mock('../common/create-notifications.js', () => ({
  createNotifications: vi.fn(),
}));

const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const CALLER: {
  agencyId: string;
  id: string;
  role: Role;
  reportsToId: string | null;
} = {
  agencyId: '00000000-0000-4000-8000-000000000001',
  id: ME,
  role: 'ACCOUNTS',
  reportsToId: null,
};

/** A prisma whose repeatable-read batch answers: no rows on the page, `total` matches, no sums. */
function serviceWith(total: number) {
  const prisma = {
    payslip: {
      findMany: vi.fn(),
      count: vi.fn(),
      aggregate: vi.fn(),
      groupBy: vi.fn(),
    },
    sensitiveRead: { create: vi.fn().mockResolvedValue({}) },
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
    const { service, prisma } = serviceWith(PAYROLL_RUN_MAX + 1);
    await expect(
      service.reconciliationExport(CALLER, { month: '2026-10' }),
    ).rejects.toThrow(BadRequestException);
    // A refused export is not a read (T-2211, D-22211).
    expect(prisma.sensitiveRead.create).not.toHaveBeenCalled();
  });

  it('writes a month at exactly the limit', async () => {
    const { service, prisma } = serviceWith(PAYROLL_RUN_MAX);
    const file = await service.reconciliationExport(CALLER, {
      month: '2026-10',
    });
    // One read row for the file, with its count and filters (T-2211, D-22211).
    expect(prisma.sensitiveRead.create).toHaveBeenCalledWith({
      data: {
        kind: 'RECONCILIATION_EXPORT',
        actorId: ME,
        rowCount: 0,
        filters: { month: '2026-10' },
      },
    });
    expect(file.fileName).toBe('disbursement-reconciliation-2026-10.csv');
    expect(file.csv.startsWith('﻿Month,')).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Rule specs (T-2353): a mocked PrismaService, the `where` and the written data asserted.
// ---------------------------------------------------------------------------------------------------------------

const AGENCY = CALLER.agencyId;
const OWNER = { ...CALLER, role: 'BOSS' as Role };
const OTHER = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
const SLIP = '11111111-1111-4111-8111-111111111111';
const SLIP_B = '22222222-2222-4222-8222-222222222222';
const PAYMENT = '99999999-9999-4999-8999-999999999999';
const USER_1 = '33333333-3333-4333-8333-333333333333';
const OCT = new Date('2026-10-01T00:00:00.000Z');
/** 2026-12-05 15:30 India time. */
const NOW = new Date('2026-12-05T10:00:00.000Z');

const lockedRow = (over: Record<string, unknown> = {}) => ({
  code: 7,
  grossPaise: 500000,
  earningsPaise: 0,
  unpaidLeavePaise: 0,
  deductionsPaise: 0,
  disbursedPaise: 0,
  month: OCT,
  approvedAt: new Date('2026-11-01T00:00:00.000Z'),
  ...over,
});

const paymentRow = (over: Record<string, unknown> = {}) => ({
  id: PAYMENT,
  payslipId: SLIP,
  status: 'PAID' as 'PAID' | 'FAILED' | 'REVERSED',
  amountPaise: 500000,
  reference: 'UTR1',
  paidOn: new Date('2026-12-01T00:00:00.000Z'),
  failureReason: null as string | null,
  reverseReason: null as string | null,
  reversedAt: null as Date | null,
  createdAt: new Date('2026-12-02T03:00:00.000Z'),
  recordedBy: { id: ME, name: 'Deepa' },
  reversedBy: null,
  ...over,
});

function harness(requireSecond = false) {
  const db = {
    payslip: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      count: vi.fn(),
      aggregate: vi.fn(),
      groupBy: vi.fn(),
      update: vi.fn().mockResolvedValue({ id: SLIP }),
      updateManyAndReturn: vi.fn(),
    },
    payslipDisbursement: {
      findFirst: vi.fn().mockResolvedValue(null),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn(),
      updateMany: vi.fn(),
      groupBy: vi.fn().mockResolvedValue([]),
      findUniqueOrThrow: vi.fn(),
    },
    payslipDisbursementEvent: {
      create: vi.fn().mockResolvedValue({ id: 'e' }),
    },
    payslipApprovalEvent: {
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    employeeIdentity: { findMany: vi.fn() },
    user: { findMany: vi.fn().mockResolvedValue([]) },
    sensitiveRead: { create: vi.fn().mockResolvedValue({}) },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(),
  };
  db.$transaction.mockImplementation(async (arg: unknown) =>
    Array.isArray(arg)
      ? Promise.all(arg)
      : (arg as (tx: unknown) => Promise<unknown>)(db),
  );
  const settings = { get: vi.fn().mockResolvedValue(requireSecond) };
  const identity = { revealPayees: vi.fn() };
  const service = new PayrollDisbursementsService(
    db as unknown as PrismaService,
    identity as unknown as EmployeeIdentityService,
    settings as unknown as AppSettingsService,
  );
  return { db, service, settings, identity };
}
type Harness = ReturnType<typeof harness>;

/** The mocks a record, a batch or a statement line needs: scope check passes, the lock row, the create echo. */
function openPayslip(h: Harness, locked = lockedRow()) {
  h.db.payslip.count.mockResolvedValue(1);
  h.db.$queryRaw.mockResolvedValue([locked]);
  h.db.payslipDisbursement.create.mockImplementation(
    async ({ data }: { data: Record<string, unknown> }) =>
      paymentRow({
        status: data.status,
        amountPaise: data.amountPaise,
        reference: data.reference,
        paidOn: data.paidOn,
        failureReason: data.failureReason,
      }),
  );
}

const recordDto = (over: Record<string, unknown> = {}) =>
  ({
    payslipId: SLIP,
    outcome: 'PAID',
    amountPaise: 500000,
    reference: 'UTR1',
    paidOn: '2026-12-01',
    reason: null,
    ...over,
  }) as unknown as RecordDisbursementDto;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.mocked(createNotifications).mockReset().mockResolvedValue(0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const reconRow = (over: Record<string, unknown> = {}) => ({
  id: SLIP,
  code: 7,
  month: OCT,
  weekStart: null,
  grossPaise: 100000,
  earningsPaise: 0,
  unpaidLeavePaise: 0,
  deductionsPaise: 0,
  disbursedPaise: 0,
  disbursementState: 'PENDING',
  approvedAt: null,
  generatedById: OTHER,
  approvedBy: null,
  failedDisbursements: 0,
  reversedDisbursements: 0,
  user: { id: USER_1, name: 'Deepa' },
  ...over,
});

/** Answers the six reads of `readReconciliation` in order, then the month's payslips waiting for approval. */
function reconAnswers(
  h: Harness,
  a: {
    rows?: unknown[];
    total?: number;
    sum?: Record<string, number | null>;
    byState?: { disbursementState: string; _count: { _all: number } }[];
    exceptionCount?: number;
    unapprovedCount?: number;
    awaiting?: unknown[];
  } = {},
) {
  h.db.payslip.findMany.mockResolvedValue(a.rows ?? []);
  h.db.payslip.count
    .mockResolvedValueOnce(a.total ?? 0)
    .mockResolvedValueOnce(a.exceptionCount ?? 0)
    .mockResolvedValueOnce(a.unapprovedCount ?? 0);
  h.db.payslip.aggregate.mockResolvedValue({ _sum: a.sum ?? {} });
  h.db.payslip.groupBy
    .mockResolvedValueOnce(a.byState ?? [])
    .mockResolvedValueOnce(a.awaiting ?? []);
}

const EXCEPTION = {
  NOT: { disbursementState: 'PAID' },
  OR: [
    { reversedDisbursements: { gt: 0 } },
    { failedDisbursements: { gt: 0 } },
    { disbursementState: 'PART_PAID' },
  ],
};

describe('PayrollDisbursementsService.reconciliation (T-902)', () => {
  const query = { month: '2026-10', page: 1, pageSize: 20 };

  describe('awaitingApproval (T-2508, D-22508b)', () => {
    const awaiting = [
      {
        generatedById: OTHER,
        _count: { _all: 3 },
        _sum: {
          grossPaise: 300_000,
          earningsPaise: 5_000,
          unpaidLeavePaise: 10_000,
          deductionsPaise: 45_000,
        },
      },
      {
        generatedById: ME,
        _count: { _all: 2 },
        _sum: {
          grossPaise: 200_000,
          earningsPaise: 0,
          unpaidLeavePaise: 0,
          deductionsPaise: null,
        },
      },
    ];

    it('counts the whole month whatever the filters show, and leaves out what the caller ran', async () => {
      const h = harness();
      reconAnswers(h, { awaiting, unapprovedCount: 1 });
      const page = await h.service.reconciliation(CALLER, {
        ...query,
        q: 'deepa',
        exceptionsOnly: true,
      });
      expect(h.db.payslip.groupBy).toHaveBeenLastCalledWith({
        by: ['generatedById'],
        where: {
          AND: [
            { user: { agencyId: AGENCY } },
            { archivedAt: null, approvedAt: null, month: OCT },
          ],
        },
        _count: { _all: true },
        _sum: {
          grossPaise: true,
          earningsPaise: true,
          unpaidLeavePaise: true,
          deductionsPaise: true,
        },
        orderBy: { generatedById: 'asc' },
      });
      expect(page.awaitingApproval).toEqual({
        count: 3,
        netPaise: 250_000,
        needOtherApprover: 2,
      });
    });

    it('takes in what the Owner ran, unless the agency needs a second approver', async () => {
      const h = harness(false);
      reconAnswers(h, {
        awaiting: [{ ...awaiting[1], generatedById: OWNER.id }],
      });
      expect(
        (await h.service.reconciliation(OWNER, query)).awaitingApproval,
      ).toEqual({ count: 2, netPaise: 200_000, needOtherApprover: 0 });
      const strict = harness(true);
      reconAnswers(strict, {
        awaiting: [{ ...awaiting[1], generatedById: OWNER.id }],
      });
      expect(
        (await strict.service.reconciliation(OWNER, query)).awaitingApproval,
      ).toEqual({ count: 0, netPaise: 0, needOtherApprover: 2 });
    });

    it('is zero when nothing waits', async () => {
      const h = harness();
      reconAnswers(h);
      expect(
        (await h.service.reconciliation(CALLER, query)).awaitingApproval,
      ).toEqual({ count: 0, netPaise: 0, needOtherApprover: 0 });
    });
  });

  it('reads the caller agency payslips in force of the month, newest code first, in one repeatable-read batch', async () => {
    const h = harness();
    reconAnswers(h);
    await h.service.reconciliation(CALLER, query);
    const where = {
      AND: [
        { user: { agencyId: AGENCY } },
        { archivedAt: null },
        { month: OCT },
      ],
    };
    expect(h.db.payslip.findMany).toHaveBeenCalledWith({
      where,
      select: expect.any(Object),
      orderBy: [{ code: 'desc' }],
      skip: 0,
      take: 20,
    });
    expect(h.db.payslip.count).toHaveBeenNthCalledWith(1, { where });
    expect(h.db.payslip.count).toHaveBeenNthCalledWith(2, {
      where: { AND: [where, EXCEPTION] },
    });
    expect(h.db.payslip.count).toHaveBeenNthCalledWith(3, {
      where: { AND: [where, { approvedAt: null }] },
    });
    expect(h.db.$transaction).toHaveBeenCalledWith(
      expect.any(Array),
      READ_TRANSACTION,
    );
    expect(h.settings.get).toHaveBeenCalledWith(
      'payroll.requireSecondApprover',
      AGENCY,
    );
  });

  it.each(['MANAGER', 'TL', 'RECRUITER'] as const)(
    'gives a %s a where that matches nothing and empty totals',
    async (role) => {
      const h = harness();
      reconAnswers(h);
      const page = await h.service.reconciliation({ ...CALLER, role }, query);
      expect(h.db.payslip.findMany.mock.calls[0][0].where.AND[0]).toEqual({
        id: { in: [] },
      });
      expect(page.items).toEqual([]);
      expect(page.total).toBe(0);
      expect(page.totals).toEqual({
        duePaise: 0,
        disbursedPaise: 0,
        balancePaise: 0,
        exceptionCount: 0,
        unapprovedCount: 0,
        pendingCount: 0,
        partPaidCount: 0,
        paidCount: 0,
      });
    },
  );

  it('binds the Owner to the agency too, never to every payslip', async () => {
    const h = harness();
    reconAnswers(h);
    await h.service.reconciliation(OWNER, query);
    expect(h.db.payslip.findMany.mock.calls[0][0].where.AND[0]).toEqual({
      user: { agencyId: AGENCY },
    });
  });

  it('adds a case-insensitive name or email term for q, and none without it', async () => {
    const h = harness();
    reconAnswers(h);
    await h.service.reconciliation(CALLER, { ...query, q: 'deep' });
    const contains = { contains: 'deep', mode: 'insensitive' };
    expect(h.db.payslip.findMany.mock.calls[0][0].where.AND).toContainEqual({
      user: { OR: [{ name: contains }, { email: contains }] },
    });
    const h2 = harness();
    reconAnswers(h2);
    await h2.service.reconciliation(CALLER, query);
    expect(h2.db.payslip.findMany.mock.calls[0][0].where.AND).toHaveLength(3);
  });

  it('adds the state term, the exception term, or both', async () => {
    const h = harness();
    reconAnswers(h);
    await h.service.reconciliation(CALLER, { ...query, state: 'PART_PAID' });
    expect(h.db.payslip.findMany.mock.calls[0][0].where.AND).toContainEqual({
      disbursementState: 'PART_PAID',
    });
    const h2 = harness();
    reconAnswers(h2);
    await h2.service.reconciliation(CALLER, { ...query, exceptionsOnly: true });
    const where = h2.db.payslip.findMany.mock.calls[0][0].where;
    expect(where.AND).toContainEqual(EXCEPTION);
    expect(h2.db.payslip.count.mock.calls[0][0].where).toEqual(where);
    expect(h2.db.payslip.aggregate.mock.calls[0][0].where).toEqual(where);
    const h3 = harness();
    reconAnswers(h3);
    await h3.service.reconciliation(CALLER, {
      ...query,
      state: 'PENDING',
      exceptionsOnly: true,
    });
    expect(h3.db.payslip.findMany.mock.calls[0][0].where.AND).toHaveLength(5);
  });

  it('pages past the end with empty items and the real total', async () => {
    const h = harness();
    reconAnswers(h, { rows: [], total: 3 });
    const page = await h.service.reconciliation(CALLER, {
      ...query,
      page: 99,
      pageSize: 20,
    });
    expect(h.db.payslip.findMany.mock.calls[0][0]).toMatchObject({
      skip: 98 * 20,
      take: 20,
    });
    expect(page).toMatchObject({ items: [], total: 3, page: 99, pageSize: 20 });
  });

  it('clamps a row balance at zero but lets the total balance go negative (pinned)', async () => {
    const h = harness();
    reconAnswers(h, {
      rows: [reconRow({ disbursedPaise: 120000, disbursementState: 'PAID' })],
      total: 1,
      sum: {
        grossPaise: 100000,
        earningsPaise: 0,
        unpaidLeavePaise: 0,
        deductionsPaise: 0,
        disbursedPaise: 120000,
      },
    });
    const page = await h.service.reconciliation(CALLER, query);
    expect(page.items[0]).toMatchObject({
      netPaise: 100000,
      disbursedPaise: 120000,
      balancePaise: 0,
    });
    expect(page.totals).toMatchObject({
      duePaise: 100000,
      disbursedPaise: 120000,
      balancePaise: -20000,
    });
  });

  it('computes net as gross plus earnings less unpaid leave and deductions, in integer paise', async () => {
    const h = harness();
    reconAnswers(h, {
      rows: [
        reconRow({
          grossPaise: 100001,
          earningsPaise: 5,
          unpaidLeavePaise: 3,
          deductionsPaise: 1,
        }),
      ],
      total: 1,
      sum: {
        grossPaise: 100001,
        earningsPaise: 5,
        unpaidLeavePaise: 3,
        deductionsPaise: 1,
        disbursedPaise: 0,
      },
    });
    const page = await h.service.reconciliation(CALLER, query);
    expect(page.items[0].netPaise).toBe(100002);
    expect(page.items[0].balancePaise).toBe(100002);
    expect(page.totals.duePaise).toBe(100002);
  });

  it('reads missing sums as zero', async () => {
    const h = harness();
    reconAnswers(h, {
      sum: {
        grossPaise: null,
        earningsPaise: null,
        unpaidLeavePaise: null,
        deductionsPaise: null,
        disbursedPaise: null,
      },
    });
    const page = await h.service.reconciliation(CALLER, query);
    expect(page.totals).toMatchObject({
      duePaise: 0,
      disbursedPaise: 0,
      balancePaise: 0,
    });
  });

  it('counts the states from the group-by and gives a missing state zero', async () => {
    const h = harness();
    reconAnswers(h, {
      byState: [
        { disbursementState: 'PENDING', _count: { _all: 3 } },
        { disbursementState: 'PART_PAID', _count: { _all: 1 } },
        { disbursementState: 'PAID', _count: { _all: 2 } },
      ],
      exceptionCount: 4,
      unapprovedCount: 5,
    });
    const page = await h.service.reconciliation(CALLER, query);
    expect(page.totals).toMatchObject({
      pendingCount: 3,
      partPaidCount: 1,
      paidCount: 2,
      exceptionCount: 4,
      unapprovedCount: 5,
    });
    const h2 = harness();
    reconAnswers(h2, {
      byState: [{ disbursementState: 'PAID', _count: { _all: 2 } }],
    });
    const page2 = await h2.service.reconciliation(CALLER, query);
    expect(page2.totals).toMatchObject({
      pendingCount: 0,
      partPaidCount: 0,
      paidCount: 2,
    });
  });

  it('maps a row: month label, dates, exception, counts', async () => {
    const h = harness();
    reconAnswers(h, {
      rows: [
        reconRow({
          weekStart: new Date('2026-10-05T00:00:00.000Z'),
          approvedAt: new Date('2026-11-01T05:00:00.000Z'),
          approvedBy: { id: OTHER, name: 'Deepa' },
          disbursedPaise: 40000,
          disbursementState: 'PART_PAID',
          failedDisbursements: 1,
          reversedDisbursements: 2,
        }),
      ],
      total: 1,
    });
    const { items } = await h.service.reconciliation(CALLER, query);
    expect(items[0]).toMatchObject({
      id: SLIP,
      code: 7,
      month: '2026-10',
      weekStart: '2026-10-05',
      approvedAt: '2026-11-01T05:00:00.000Z',
      approvedBy: { id: OTHER, name: 'Deepa' },
      state: 'PART_PAID',
      exception: 'REVERSED',
      failedCount: 1,
      reversedCount: 2,
      balancePaise: 60000,
    });
  });

  describe('canApprove', () => {
    const approveFlag = async (
      caller: typeof CALLER,
      over: Record<string, unknown>,
      requireSecond: boolean,
    ) => {
      const h = harness(requireSecond);
      reconAnswers(h, { rows: [reconRow(over)], total: 1 });
      const { items } = await h.service.reconciliation(caller, query);
      return items[0].canApprove;
    };
    it('refuses Accounts a payslip they ran themselves', async () => {
      expect(await approveFlag(CALLER, { generatedById: ME }, false)).toBe(
        false,
      );
    });
    it('lets Accounts approve a payslip someone else ran', async () => {
      expect(await approveFlag(CALLER, { generatedById: OTHER }, false)).toBe(
        true,
      );
    });
    it('lets the Owner approve their own run unless a second approver is required', async () => {
      expect(await approveFlag(OWNER, { generatedById: ME }, false)).toBe(true);
      expect(await approveFlag(OWNER, { generatedById: ME }, true)).toBe(false);
      expect(await approveFlag(OWNER, { generatedById: OTHER }, true)).toBe(
        true,
      );
    });
    it('is false for a payslip already approved', async () => {
      expect(
        await approveFlag(
          OWNER,
          { generatedById: OTHER, approvedAt: new Date() },
          false,
        ),
      ).toBe(false);
    });
  });

  describe('canRevoke', () => {
    const revokeFlag = async (over: Record<string, unknown>) => {
      const h = harness();
      reconAnswers(h, { rows: [reconRow(over)], total: 1 });
      const { items } = await h.service.reconciliation(CALLER, query);
      return items[0].canRevoke;
    };
    const approved = { approvedAt: new Date() };
    it('is true for an approved payslip with no payment, failure or reversal', async () => {
      expect(await revokeFlag(approved)).toBe(true);
    });
    it('is false when not approved', async () => {
      expect(await revokeFlag({})).toBe(false);
    });
    it.each([
      { disbursedPaise: 1 },
      { failedDisbursements: 1 },
      { reversedDisbursements: 1 },
    ])('is false when any one of them is set: %o', async (extra) => {
      expect(await revokeFlag({ ...approved, ...extra })).toBe(false);
    });
  });
});

describe('PayrollDisbursementsService.reconciliationExport rows (T-1024)', () => {
  it('reads every match from the start with one row more than the limit, and logs the row count and filters', async () => {
    const h = harness();
    reconAnswers(h, {
      rows: [reconRow(), reconRow({ id: SLIP_B, code: 8 })],
      total: 2,
    });
    const file = await h.service.reconciliationExport(CALLER, {
      month: '2026-10',
      q: 'deep',
      exceptionsOnly: true,
    });
    expect(h.db.payslip.findMany.mock.calls[0][0]).toMatchObject({
      skip: 0,
      take: PAYROLL_RUN_MAX + 1,
    });
    expect(h.db.sensitiveRead.create).toHaveBeenCalledWith({
      data: {
        kind: 'RECONCILIATION_EXPORT',
        actorId: ME,
        rowCount: 2,
        filters: { exceptionsOnly: true, month: '2026-10', q: 'deep' },
      },
    });
    expect(file.csv).toContain('PAY-0007');
    expect(file.csv).toContain('PAY-0008');
  });

  it('is scoped like the screen: a Manager gets no rows from the file', async () => {
    const h = harness();
    reconAnswers(h);
    await h.service.reconciliationExport(
      { ...CALLER, role: 'MANAGER' },
      { month: '2026-10' },
    );
    expect(h.db.payslip.findMany.mock.calls[0][0].where.AND[0]).toEqual({
      id: { in: [] },
    });
  });
});

describe('PayrollDisbursementsService.list', () => {
  const query = { payslipId: SLIP, page: 1, pageSize: 20 };

  it('is a 404 for a payslip outside the scope and reads no payments', async () => {
    const h = harness();
    h.db.payslip.findFirst.mockResolvedValue(null);
    await expect(
      h.service.list({ ...CALLER, role: 'MANAGER' }, query),
    ).rejects.toThrow(new NotFoundException('This payslip was not found.'));
    expect(h.db.payslip.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: SLIP }, { id: { in: [] } }] },
      select: { id: true },
    });
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });

  it('reads the payments newest first and maps dates to strings', async () => {
    const h = harness();
    h.db.payslip.findFirst.mockResolvedValue({ id: SLIP });
    h.db.payslipDisbursement.findFirst.mockReset();
    const findMany = vi.fn().mockResolvedValue([
      paymentRow({
        status: 'REVERSED',
        reversedAt: new Date('2026-12-03T04:00:00.000Z'),
      }),
    ]);
    const count = vi.fn().mockResolvedValue(1);
    Object.assign(h.db.payslipDisbursement, { findMany, count });
    const page = await h.service.list(CALLER, query);
    expect(h.db.payslip.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: SLIP }, { user: { agencyId: AGENCY } }] },
      select: { id: true },
    });
    expect(findMany).toHaveBeenCalledWith({
      where: { payslipId: SLIP },
      select: expect.any(Object),
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: 0,
      take: 20,
    });
    expect(count).toHaveBeenCalledWith({ where: { payslipId: SLIP } });
    expect(page.items[0]).toMatchObject({
      paidOn: '2026-12-01',
      createdAt: '2026-12-02T03:00:00.000Z',
      reversedAt: '2026-12-03T04:00:00.000Z',
    });
  });

  it('pages past the end with empty items, the real total and the paging fields', async () => {
    const h = harness();
    h.db.payslip.findFirst.mockResolvedValue({ id: SLIP });
    const findMany = vi.fn().mockResolvedValue([]);
    Object.assign(h.db.payslipDisbursement, {
      findMany,
      count: vi.fn().mockResolvedValue(3),
    });
    const page = await h.service.list(CALLER, { ...query, page: 99 });
    expect(findMany.mock.calls[0][0]).toMatchObject({
      skip: 98 * 20,
      take: 20,
    });
    expect(page).toEqual({ items: [], total: 3, page: 99, pageSize: 20 });
  });
});

describe('PayrollDisbursementsService.record (T-902)', () => {
  it('refuses a failed payment with no reason, and a paid one with a reason, before any read', async () => {
    const h = harness();
    await expect(
      h.service.record(CALLER, recordDto({ outcome: 'FAILED', reason: null })),
    ).rejects.toThrow(
      new BadRequestException("Enter the bank's reason for the failure."),
    );
    await expect(
      h.service.record(CALLER, recordDto({ outcome: 'PAID', reason: 'x' })),
    ).rejects.toThrow(
      new BadRequestException('A reason is only for a failed payment.'),
    );
    expect(h.db.payslip.count).not.toHaveBeenCalled();
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });

  it('is a 404 for a payslip outside the scope or archived, with no write', async () => {
    const h = harness();
    h.db.payslip.count.mockResolvedValue(0);
    await expect(h.service.record(CALLER, recordDto())).rejects.toThrow(
      new NotFoundException('This payslip was not found.'),
    );
    expect(h.db.payslip.count).toHaveBeenCalledWith({
      where: {
        AND: [
          { id: { in: [SLIP] } },
          { user: { agencyId: AGENCY } },
          { archivedAt: null },
        ],
      },
    });
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a payment above net pay (400) with no write', async () => {
    const h = harness();
    openPayslip(h);
    await expect(
      h.service.record(CALLER, recordDto({ amountPaise: 500001 })),
    ).rejects.toThrow(
      new BadRequestException(
        "The amount is more than this payslip's net pay.",
      ),
    );
    expect(h.db.payslipDisbursement.create).not.toHaveBeenCalled();
  });

  it('refuses a paid amount above what is still owed (409), allows exactly the balance', async () => {
    const h = harness();
    openPayslip(h, lockedRow({ disbursedPaise: 300000 }));
    await expect(
      h.service.record(CALLER, recordDto({ amountPaise: 200001 })),
    ).rejects.toThrow(
      new ConflictException('This is more than is still owed on this payslip.'),
    );
    expect(h.db.payslipDisbursement.create).not.toHaveBeenCalled();
    const row = await h.service.record(
      CALLER,
      recordDto({ amountPaise: 200000 }),
    );
    expect(row).toMatchObject({ status: 'PAID', amountPaise: 200000 });
  });

  it('lets a failed payment exceed the balance owed but not the net pay', async () => {
    const h = harness();
    openPayslip(h, lockedRow({ disbursedPaise: 300000 }));
    h.db.payslip.findUniqueOrThrow.mockResolvedValue({
      code: 7,
      month: OCT,
      archivedAt: null,
      user: { name: 'Deepa' },
    });
    const row = await h.service.record(
      CALLER,
      recordDto({
        outcome: 'FAILED',
        reason: 'Account closed',
        amountPaise: 400000,
      }),
    );
    expect(row).toMatchObject({
      status: 'FAILED',
      failureReason: 'Account closed',
    });
    await expect(
      h.service.record(
        CALLER,
        recordDto({ outcome: 'FAILED', reason: 'x', amountPaise: 500001 }),
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('refuses a payslip that is not approved, with its zero-padded code', async () => {
    const h = harness();
    openPayslip(h, lockedRow({ approvedAt: null }));
    await expect(h.service.record(CALLER, recordDto())).rejects.toThrow(
      new ConflictException('PAY-0007 has not been approved for payment yet.'),
    );
    openPayslip(h, lockedRow({ approvedAt: null, code: 1234 }));
    await expect(h.service.record(CALLER, recordDto())).rejects.toThrow(
      'PAY-1234 has not been approved for payment yet.',
    );
    expect(h.db.payslipDisbursement.create).not.toHaveBeenCalled();
  });

  it('refuses a date in the future by the India day, not the UTC day', async () => {
    const h = harness();
    // 2026-12-05 19:00 UTC is 2026-12-06 00:30 in India: the 6th is today, the 7th is tomorrow.
    vi.setSystemTime(new Date('2026-12-05T19:00:00.000Z'));
    openPayslip(h);
    await expect(
      h.service.record(CALLER, recordDto({ paidOn: '2026-12-07' })),
    ).rejects.toThrow(
      new BadRequestException("The date can't be in the future."),
    );
    expect(h.db.payslip.count).not.toHaveBeenCalled();
    const row = await h.service.record(
      CALLER,
      recordDto({ paidOn: '2026-12-06' }),
    );
    expect(row.paidOn).toBe('2026-12-06');
    // 23:30 India time on the 5th: the 6th has not begun.
    vi.setSystemTime(new Date('2026-12-05T18:00:00.000Z'));
    await expect(
      h.service.record(CALLER, recordDto({ paidOn: '2026-12-06' })),
    ).rejects.toThrow("The date can't be in the future.");
  });

  it('refuses a date before the payslip month and allows its first day', async () => {
    const h = harness();
    openPayslip(h);
    await expect(
      h.service.record(CALLER, recordDto({ paidOn: '2026-09-30' })),
    ).rejects.toThrow(
      new BadRequestException(
        "The date can't be before the month this payslip is for.",
      ),
    );
    const row = await h.service.record(
      CALLER,
      recordDto({ paidOn: '2026-10-01' }),
    );
    expect(row.paidOn).toBe('2026-10-01');
  });

  it('refuses the same bank reference with the same status on one payslip', async () => {
    const h = harness();
    openPayslip(h);
    h.db.payslipDisbursement.count.mockResolvedValue(1);
    await expect(h.service.record(CALLER, recordDto())).rejects.toThrow(
      new ConflictException(
        'This bank reference is already recorded for this payslip.',
      ),
    );
    expect(h.db.payslipDisbursement.count).toHaveBeenCalledWith({
      where: { payslipId: SLIP, reference: 'UTR1', status: 'PAID' },
    });
    expect(h.db.payslipDisbursement.create).not.toHaveBeenCalled();
    expect(h.db.payslip.update).not.toHaveBeenCalled();
  });

  it('locks the payslip in force and writes the row, its event and the settled totals', async () => {
    const h = harness();
    openPayslip(h, lockedRow({ disbursedPaise: 300000 }));
    h.db.payslipDisbursement.groupBy.mockResolvedValue([
      { status: 'PAID', _sum: { amountPaise: 500000 }, _count: { _all: 2 } },
    ]);
    const row = await h.service.record(
      CALLER,
      recordDto({ amountPaise: 200000 }),
    );
    const [strings, ...values] = h.db.$queryRaw.mock.calls[0];
    expect(strings.join('?')).toContain('FOR UPDATE');
    expect(values).toEqual([SLIP, true]);
    expect(h.db.payslipDisbursement.create).toHaveBeenCalledWith({
      data: {
        payslipId: SLIP,
        status: 'PAID',
        amountPaise: 200000,
        reference: 'UTR1',
        paidOn: new Date('2026-12-01T00:00:00.000Z'),
        failureReason: null,
        recordedById: ME,
        events: { create: { toStatus: 'PAID', note: null, byId: ME } },
      },
      select: expect.any(Object),
    });
    expect(h.db.payslipDisbursement.groupBy).toHaveBeenCalledWith({
      by: ['status'],
      where: { payslipId: SLIP },
      _sum: { amountPaise: true },
      _count: { _all: true },
      orderBy: { status: 'asc' },
    });
    expect(h.db.payslip.update).toHaveBeenCalledWith({
      where: { id: SLIP },
      data: {
        disbursedPaise: 500000,
        disbursementState: 'PAID',
        failedDisbursements: 0,
        reversedDisbursements: 0,
      },
      select: { id: true },
    });
    expect(row).toMatchObject({ status: 'PAID', paidOn: '2026-12-01' });
    // A paid record raises no notice.
    expect(createNotifications).not.toHaveBeenCalled();
    expect(h.db.payslip.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('stores the bank reason of a failed payment on the row and in its event', async () => {
    const h = harness();
    openPayslip(h);
    h.db.payslip.findUniqueOrThrow.mockResolvedValue({
      code: 7,
      month: OCT,
      archivedAt: null,
      user: { name: 'Deepa' },
    });
    await h.service.record(
      CALLER,
      recordDto({
        outcome: 'FAILED',
        reason: 'Account closed',
        amountPaise: 1000,
      }),
    );
    expect(h.db.payslipDisbursement.create.mock.calls[0][0].data).toMatchObject(
      {
        status: 'FAILED',
        failureReason: 'Account closed',
        events: {
          create: { toStatus: 'FAILED', note: 'Account closed', byId: ME },
        },
      },
    );
  });
});

describe('PayrollDisbursementsService notices (T-1024, D-417)', () => {
  const failRecord = (h: Harness) => {
    openPayslip(h);
    return h.service.record(
      CALLER,
      recordDto({
        outcome: 'FAILED',
        reason: 'Account closed',
        amountPaise: 1000,
      }),
    );
  };

  it('tells the other Owner and Accounts people of the agency once a payment failed, after the commit', async () => {
    const h = harness();
    h.db.payslip.findUniqueOrThrow.mockResolvedValue({
      code: 7,
      month: OCT,
      archivedAt: null,
      user: { name: 'Deepa' },
    });
    h.db.user.findMany.mockResolvedValue([{ id: 'u-a' }, { id: 'u-b' }]);
    await failRecord(h);
    expect(h.db.user.findMany).toHaveBeenCalledWith({
      where: {
        agencyId: AGENCY,
        role: { in: ['BOSS', 'ACCOUNTS'] },
        archivedAt: null,
        id: { not: ME },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    const message =
      'The salary payment for Deepa (PAY-0007, 2026-10) failed. It needs to be paid again.';
    expect(createNotifications).toHaveBeenCalledWith(
      h.db,
      [
        {
          userId: 'u-a',
          kind: 'DISBURSEMENT_FAILED',
          message,
          month: '2026-10',
          disbursementId: PAYMENT,
        },
        {
          userId: 'u-b',
          kind: 'DISBURSEMENT_FAILED',
          message,
          month: '2026-10',
          disbursementId: PAYMENT,
        },
      ],
      { skipDuplicates: true },
    );
    // No amount and no account number in the sentence.
    expect(message).not.toContain('₹');
  });

  it('never fails the payment when the notice fails, and logs only the error name', async () => {
    const h = harness();
    h.db.payslip.findUniqueOrThrow.mockResolvedValue({
      code: 7,
      month: OCT,
      archivedAt: null,
      user: { name: 'Deepa' },
    });
    h.db.user.findMany.mockResolvedValue([{ id: 'u-a' }]);
    const error = new Error('secret query detail');
    error.name = 'PrismaClientKnownRequestError';
    vi.mocked(createNotifications).mockRejectedValue(error);
    const log = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const row = await failRecord(h);
    expect(row.status).toBe('FAILED');
    expect(log).toHaveBeenCalledTimes(1);
    const text = String(log.mock.calls[0][0]);
    expect(text).toContain('PrismaClientKnownRequestError');
    expect(text).toContain(PAYMENT);
    expect(text).not.toContain('secret query detail');
  });

  it('survives a payslip that cannot be read for the notice', async () => {
    const h = harness();
    h.db.payslip.findUniqueOrThrow.mockRejectedValue('not an Error');
    const log = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    await expect(failRecord(h)).resolves.toMatchObject({ status: 'FAILED' });
    expect(String(log.mock.calls[0][0])).toContain('unknown error');
  });

  it('leaves out the ask to pay again for a voided payslip', async () => {
    const h = harness();
    h.db.payslip.findUniqueOrThrow.mockResolvedValue({
      code: 7,
      month: OCT,
      archivedAt: new Date('2026-11-20T00:00:00.000Z'),
      user: { name: 'Deepa' },
    });
    h.db.user.findMany.mockResolvedValue([{ id: 'u-a' }]);
    await failRecord(h);
    const rows = vi.mocked(createNotifications).mock.calls[0][1];
    expect(rows[0].message).toBe(
      'The salary payment for Deepa (PAY-0007, 2026-10) failed.',
    );
  });

  it('raises a notice with no recipients when the caller is the only Owner or Accounts person', async () => {
    const h = harness();
    h.db.payslip.findUniqueOrThrow.mockResolvedValue({
      code: 7,
      month: OCT,
      archivedAt: null,
      user: { name: 'Deepa' },
    });
    h.db.user.findMany.mockResolvedValue([]);
    await failRecord(h);
    expect(vi.mocked(createNotifications).mock.calls[0][1]).toEqual([]);
  });
});

describe('PayrollDisbursementsService.batch (D-339, D-340)', () => {
  const batchDto = (ids: string[], over: Record<string, unknown> = {}) =>
    ({
      payslipIds: ids,
      reference: 'BATCH1',
      paidOn: '2026-12-01',
      ...over,
    }) as BatchDisbursementDto;

  it('pays each payslip what is owed on it, under one reference, locking in id order', async () => {
    const h = harness();
    h.db.payslip.count.mockResolvedValue(2);
    h.db.$queryRaw
      .mockResolvedValueOnce([lockedRow({ code: 7, grossPaise: 100000 })])
      .mockResolvedValueOnce([
        lockedRow({ code: 8, grossPaise: 90000, disbursedPaise: 40000 }),
      ]);
    h.db.payslipDisbursement.create.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) =>
        paymentRow({
          payslipId: data.payslipId,
          amountPaise: data.amountPaise,
        }),
    );
    const { items } = await h.service.batch(CALLER, batchDto([SLIP_B, SLIP]));
    expect(h.db.$queryRaw.mock.calls.map((c) => c[1])).toEqual([SLIP, SLIP_B]);
    const data = h.db.payslipDisbursement.create.mock.calls.map(
      (c) => c[0].data,
    );
    expect(data).toMatchObject([
      {
        payslipId: SLIP,
        amountPaise: 100000,
        status: 'PAID',
        reference: 'BATCH1',
      },
      {
        payslipId: SLIP_B,
        amountPaise: 50000,
        status: 'PAID',
        reference: 'BATCH1',
      },
    ]);
    expect(items).toHaveLength(2);
  });

  it('refuses the whole batch when any payslip is outside the scope, before opening a transaction', async () => {
    const h = harness();
    h.db.payslip.count.mockResolvedValue(1);
    await expect(
      h.service.batch(CALLER, batchDto([SLIP, SLIP_B])),
    ).rejects.toThrow(new NotFoundException('This payslip was not found.'));
    expect(h.db.payslip.count).toHaveBeenCalledWith({
      where: {
        AND: [
          { id: { in: [SLIP, SLIP_B] } },
          { user: { agencyId: AGENCY } },
          { archivedAt: null },
        ],
      },
    });
    expect(h.db.$transaction).not.toHaveBeenCalled();
    expect(h.db.$queryRaw).not.toHaveBeenCalled();
  });

  it('passes by a payslip with no net pay and returns nothing when all are such', async () => {
    const h = harness();
    h.db.payslip.count.mockResolvedValue(1);
    h.db.$queryRaw.mockResolvedValue([lockedRow({ grossPaise: 0 })]);
    const { items } = await h.service.batch(CALLER, batchDto([SLIP]));
    expect(items).toEqual([]);
    expect(h.db.payslipDisbursement.create).not.toHaveBeenCalled();
  });

  it('fails the whole batch when one payslip is already paid in full, after the first was written', async () => {
    const h = harness();
    h.db.payslip.count.mockResolvedValue(2);
    h.db.$queryRaw
      .mockResolvedValueOnce([lockedRow({ code: 7 })])
      .mockResolvedValueOnce([lockedRow({ code: 8, disbursedPaise: 500000 })]);
    h.db.payslipDisbursement.create.mockResolvedValue(paymentRow());
    await expect(
      h.service.batch(CALLER, batchDto([SLIP, SLIP_B])),
    ).rejects.toThrow(
      new ConflictException('PAY-0008 is already paid in full.'),
    );
    // The first write ran inside the same transaction callback, which rejected, so the database rolls it back.
    expect(h.db.payslipDisbursement.create).toHaveBeenCalledTimes(1);
    expect(h.db.$transaction).toHaveBeenCalledTimes(1);
  });

  it('refuses a future date before reading anything', async () => {
    const h = harness();
    await expect(
      h.service.batch(CALLER, batchDto([SLIP], { paidOn: '2026-12-06' })),
    ).rejects.toThrow("The date can't be in the future.");
    expect(h.db.payslip.count).not.toHaveBeenCalled();
  });

  it('refuses an unapproved payslip in the batch', async () => {
    const h = harness();
    h.db.payslip.count.mockResolvedValue(1);
    h.db.$queryRaw.mockResolvedValue([lockedRow({ approvedAt: null })]);
    await expect(h.service.batch(CALLER, batchDto([SLIP]))).rejects.toThrow(
      'PAY-0007 has not been approved for payment yet.',
    );
  });
});

describe('PayrollDisbursementsService.reverse (T-902)', () => {
  const reverseDto = { reason: 'Bank took it back' } as ReverseDisbursementDto;

  function reversible(h: Harness, locked = lockedRow()) {
    h.db.payslipDisbursement.findFirst.mockResolvedValue({ payslipId: SLIP });
    h.db.$queryRaw.mockResolvedValue([locked]);
    h.db.payslipDisbursement.updateMany.mockResolvedValue({ count: 1 });
    h.db.payslipDisbursement.findUniqueOrThrow.mockResolvedValue(
      paymentRow({
        status: 'REVERSED',
        reverseReason: 'Bank took it back',
        reversedAt: new Date('2026-12-05T10:00:00.000Z'),
        reversedBy: { id: ME, name: 'Deepa' },
      }),
    );
  }

  it('is a 404 for a payment whose payslip is outside the scope, with no transaction', async () => {
    const h = harness();
    h.db.payslipDisbursement.findFirst.mockResolvedValue(null);
    await expect(
      h.service.reverse(CALLER, PAYMENT, reverseDto),
    ).rejects.toThrow(new NotFoundException('This payment was not found.'));
    expect(h.db.payslipDisbursement.findFirst).toHaveBeenCalledWith({
      where: {
        AND: [{ id: PAYMENT }, { payslip: { user: { agencyId: AGENCY } } }],
      },
      select: { payslipId: true },
    });
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });

  it('is a 404 for a Manager, whose payslip scope matches nothing', async () => {
    const h = harness();
    h.db.payslipDisbursement.findFirst.mockResolvedValue(null);
    await expect(
      h.service.reverse({ ...CALLER, role: 'MANAGER' }, PAYMENT, reverseDto),
    ).rejects.toThrow(NotFoundException);
    expect(
      h.db.payslipDisbursement.findFirst.mock.calls[0][0].where.AND[1],
    ).toEqual({ payslip: { id: { in: [] } } });
  });

  it('refuses a second reversal (409) and writes no event and no totals', async () => {
    const h = harness();
    reversible(h);
    h.db.payslipDisbursement.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      h.service.reverse(CALLER, PAYMENT, reverseDto),
    ).rejects.toThrow(
      new ConflictException('Only a paid payment can be reversed.'),
    );
    const [, ...values] = h.db.$queryRaw.mock.calls[0];
    expect(values).toEqual([SLIP, false]);
    expect(h.db.payslipDisbursementEvent.create).not.toHaveBeenCalled();
    expect(h.db.payslip.update).not.toHaveBeenCalled();
    expect(createNotifications).not.toHaveBeenCalled();
  });

  it('marks the payment reversed, writes the event, settles the payslip and notifies', async () => {
    const h = harness();
    reversible(h);
    h.db.payslip.findUniqueOrThrow.mockResolvedValue({
      code: 7,
      month: OCT,
      archivedAt: null,
      user: { name: 'Deepa' },
    });
    h.db.user.findMany.mockResolvedValue([{ id: 'u-a' }]);
    const row = await h.service.reverse(CALLER, PAYMENT, reverseDto);
    expect(h.db.payslipDisbursement.updateMany).toHaveBeenCalledWith({
      where: { id: PAYMENT, status: 'PAID' },
      data: {
        status: 'REVERSED',
        reverseReason: 'Bank took it back',
        reversedAt: NOW,
        reversedById: ME,
      },
    });
    expect(h.db.payslipDisbursementEvent.create).toHaveBeenCalledWith({
      data: {
        disbursementId: PAYMENT,
        toStatus: 'REVERSED',
        note: 'Bank took it back',
        byId: ME,
      },
      select: { id: true },
    });
    // No PAID row is left, so the payslip is unpaid again.
    expect(h.db.payslip.update).toHaveBeenCalledWith({
      where: { id: SLIP },
      data: {
        disbursedPaise: 0,
        disbursementState: 'PENDING',
        failedDisbursements: 0,
        reversedDisbursements: 0,
      },
      select: { id: true },
    });
    expect(row).toMatchObject({
      status: 'REVERSED',
      reversedAt: NOW.toISOString(),
    });
    expect(vi.mocked(createNotifications).mock.calls[0][1]).toEqual([
      {
        userId: 'u-a',
        kind: 'DISBURSEMENT_REVERSED',
        message:
          'The salary payment for Deepa (PAY-0007, 2026-10) was reversed. It needs to be paid again.',
        month: '2026-10',
        disbursementId: PAYMENT,
      },
    ]);
  });

  it('works out the totals from the rows: part paid, failure and reversal counts', async () => {
    const h = harness();
    reversible(h, lockedRow({ grossPaise: 1000 }));
    h.db.payslipDisbursement.groupBy.mockResolvedValue([
      { status: 'PAID', _sum: { amountPaise: 300 }, _count: { _all: 1 } },
      { status: 'FAILED', _sum: { amountPaise: 50 }, _count: { _all: 2 } },
      { status: 'REVERSED', _sum: { amountPaise: 500 }, _count: { _all: 1 } },
    ]);
    h.db.payslip.findUniqueOrThrow.mockRejectedValue(new Error('skip notice'));
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    await h.service.reverse(CALLER, PAYMENT, reverseDto);
    expect(h.db.payslip.update.mock.calls[0][0].data).toEqual({
      disbursedPaise: 300,
      disbursementState: 'PART_PAID',
      failedDisbursements: 2,
      reversedDisbursements: 1,
    });
  });

  it('settles a payslip with no net pay as PAID', async () => {
    const h = harness();
    reversible(h, lockedRow({ grossPaise: 0 }));
    h.db.payslip.findUniqueOrThrow.mockRejectedValue(new Error('skip notice'));
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    await h.service.reverse(CALLER, PAYMENT, reverseDto);
    expect(h.db.payslip.update.mock.calls[0][0].data.disbursementState).toBe(
      'PAID',
    );
  });

  it('still reverses a payment of a voided payslip, and leaves out the ask to pay again', async () => {
    const h = harness();
    reversible(h);
    h.db.payslip.findUniqueOrThrow.mockResolvedValue({
      code: 7,
      month: OCT,
      archivedAt: new Date('2026-11-20T00:00:00.000Z'),
      user: { name: 'Deepa' },
    });
    h.db.user.findMany.mockResolvedValue([{ id: 'u-a' }]);
    await h.service.reverse(CALLER, PAYMENT, reverseDto);
    // `inForce: false`: the lock does not demand an unarchived payslip.
    expect(h.db.$queryRaw.mock.calls[0].slice(1)).toEqual([SLIP, false]);
    expect(vi.mocked(createNotifications).mock.calls[0][1][0].message).toBe(
      'The salary payment for Deepa (PAY-0007, 2026-10) was reversed.',
    );
  });

  it('is a 404 when the locked payslip row is gone', async () => {
    const h = harness();
    reversible(h);
    h.db.$queryRaw.mockResolvedValue([]);
    await expect(
      h.service.reverse(CALLER, PAYMENT, reverseDto),
    ).rejects.toThrow(new NotFoundException('This payslip was not found.'));
    expect(h.db.payslipDisbursement.updateMany).not.toHaveBeenCalled();
  });
});

describe('PayrollDisbursementsService bank file (T-1023, D-393)', () => {
  const payable = (over: Record<string, unknown> = {}) => ({
    code: 7,
    month: OCT,
    grossPaise: 100000,
    earningsPaise: 0,
    unpaidLeavePaise: 0,
    deductionsPaise: 0,
    disbursedPaise: 0,
    user: { id: USER_1, name: 'Deepa' },
    ...over,
  });
  const payee = (over: Record<string, unknown> = {}) => ({
    accountNumber: '0012345',
    ifsc: 'HDFC0001234',
    bankName: 'Bank',
    accountHolderName: null,
    ...over,
  });

  it('lists the approved, unpaid payslips of the month in the caller scope, with a take one over the limit', async () => {
    const h = harness();
    h.db.payslip.findMany.mockResolvedValue([]);
    h.db.employeeIdentity.findMany.mockResolvedValue([]);
    h.db.payslip.count.mockResolvedValue(0);
    await h.service.bankFilePreview(CALLER, '2026-10');
    expect(h.db.payslip.findMany).toHaveBeenCalledWith({
      where: {
        AND: [
          { user: { agencyId: AGENCY } },
          { archivedAt: null, approvedAt: { not: null } },
          { NOT: { disbursementState: 'PAID' } },
          { month: OCT },
        ],
      },
      select: expect.any(Object),
      orderBy: [{ user: { name: 'asc' } }, { code: 'asc' }],
      take: PAYROLL_RUN_MAX + 1,
    });
    expect(h.db.payslip.count).toHaveBeenCalledWith({
      where: {
        AND: [
          { user: { agencyId: AGENCY } },
          { archivedAt: null, approvedAt: null },
          { NOT: { disbursementState: 'PAID' } },
          { month: OCT },
        ],
      },
    });
  });

  it('refuses a month past the run limit and allows exactly the limit', async () => {
    const h = harness();
    const rows = (n: number) =>
      Array.from({ length: n }, (_, i) => payable({ code: i + 1 }));
    h.db.payslip.findMany.mockResolvedValue(rows(PAYROLL_RUN_MAX + 1));
    await expect(h.service.bankFilePreview(CALLER, '2026-10')).rejects.toThrow(
      BadRequestException,
    );
    await expect(h.service.bankFile(CALLER, '2026-10')).rejects.toThrow(
      `This month has more than ${PAYROLL_RUN_MAX} payslips to pay`,
    );
    h.db.payslip.findMany.mockResolvedValue(rows(PAYROLL_RUN_MAX));
    h.db.employeeIdentity.findMany.mockResolvedValue([]);
    h.db.payslip.count.mockResolvedValue(0);
    const preview = await h.service.bankFilePreview(CALLER, '2026-10');
    expect(preview.missingBankDetails).toHaveLength(PAYROLL_RUN_MAX);
  });

  it('drops a payslip with no balance left and counts only the ones with bank details', async () => {
    const h = harness();
    h.db.payslip.findMany.mockResolvedValue([
      payable({ code: 7 }),
      payable({ code: 8, user: { id: OTHER, name: 'Deepa' } }),
      payable({
        code: 9,
        disbursedPaise: 100000,
        user: { id: SLIP, name: 'Deepa' },
      }),
    ]);
    h.db.employeeIdentity.findMany.mockResolvedValue([{ userId: USER_1 }]);
    h.db.payslip.count.mockResolvedValue(4);
    const preview = await h.service.bankFilePreview(CALLER, '2026-10');
    expect(h.db.employeeIdentity.findMany).toHaveBeenCalledWith({
      where: {
        userId: { in: [USER_1, OTHER] },
        bankAccountCipher: { not: null },
        ifsc: { not: null },
      },
      select: { userId: true },
    });
    expect(preview).toEqual({
      month: '2026-10',
      count: 1,
      totalPaise: 100000,
      missingBankDetails: [{ code: 8, employee: 'Deepa' }],
      notApprovedCount: 4,
    });
  });

  it('decrypts nothing and logs no read for a preview', async () => {
    const h = harness();
    h.db.payslip.findMany.mockResolvedValue([payable()]);
    h.db.employeeIdentity.findMany.mockResolvedValue([{ userId: USER_1 }]);
    h.db.payslip.count.mockResolvedValue(0);
    await h.service.bankFilePreview(CALLER, '2026-10');
    expect(h.identity.revealPayees).not.toHaveBeenCalled();
    expect(h.db.sensitiveRead.create).not.toHaveBeenCalled();
  });

  it('is a 409 when nothing is payable and logs no read', async () => {
    const h = harness();
    h.db.payslip.findMany.mockResolvedValue([payable()]);
    h.identity.revealPayees.mockResolvedValue(new Map());
    await expect(h.service.bankFile(CALLER, '2026-10')).rejects.toThrow(
      new ConflictException(
        'No approved payslip of this month has a balance and bank details to put in a file.',
      ),
    );
    expect(h.db.sensitiveRead.create).not.toHaveBeenCalled();
  });

  it('reveals each payee once, falls back to the employee name, and logs one read for the file', async () => {
    const h = harness();
    h.db.payslip.findMany.mockResolvedValue([
      payable({ code: 7 }),
      payable({ code: 8, grossPaise: 50000, disbursedPaise: 10000 }),
    ]);
    h.identity.revealPayees.mockResolvedValue(new Map([[USER_1, payee()]]));
    const file = await h.service.bankFile(CALLER, '2026-10');
    expect(h.identity.revealPayees).toHaveBeenCalledWith(CALLER, [USER_1]);
    expect(file.fileName).toBe('bank-file-2026-10.csv');
    const lines = file.csv.replace('﻿', '').split('\r\n');
    expect(lines[1]).toBe(
      'PAY-0007,Deepa,Bank,HDFC0001234,0012345,1000.00,Salary 2026-10 PAY-0007',
    );
    expect(lines[2]).toContain('400.00');
    expect(lines[3]).toBe('Total,,,,,1400.00,');
    expect(h.db.sensitiveRead.create).toHaveBeenCalledWith({
      data: {
        kind: 'BANK_FILE',
        actorId: ME,
        rowCount: 2,
        filters: { layout: 'GENERIC', month: '2026-10' },
      },
    });
  });

  it('uses the account holder name when the bank has one, and the chosen layout', async () => {
    const h = harness();
    h.db.payslip.findMany.mockResolvedValue([payable()]);
    h.identity.revealPayees.mockResolvedValue(
      new Map([[USER_1, payee({ accountHolderName: 'Deepa K' })]]),
    );
    const file = await h.service.bankFile(CALLER, '2026-10', 'SBI');
    expect(file.fileName).toBe('bank-file-sbi-2026-10.csv');
    expect(file.csv.split('\r\n')[1]).toBe(
      '7,Deepa K,0012345,HDFC0001234,1000.00,Salary 2026-10 PAY-0007',
    );
    expect(h.db.sensitiveRead.create.mock.calls[0][0].data.filters).toEqual({
      layout: 'SBI',
      month: '2026-10',
    });
  });

  it('leaves a payslip out of the file when its payee is missing from the reveal (pinned)', async () => {
    const h = harness();
    h.db.payslip.findMany.mockResolvedValue([
      payable({ code: 7 }),
      payable({ code: 8, user: { id: OTHER, name: 'Deepa' } }),
    ]);
    h.identity.revealPayees.mockResolvedValue(new Map([[USER_1, payee()]]));
    const file = await h.service.bankFile(CALLER, '2026-10');
    expect(file.csv).toContain('PAY-0007');
    expect(file.csv).not.toContain('PAY-0008');
    expect(h.db.sensitiveRead.create.mock.calls[0][0].data.rowCount).toBe(1);
  });
});

describe('PayrollDisbursementsService statement import (T-1023, D-394, T-1220)', () => {
  const HEADER =
    'Reference,Date,Amount,Narration,Status,Reason,Original reference';
  const file = (rows: string[][]): UploadedImport => {
    const buffer = Buffer.from(
      [HEADER, ...rows.map((r) => r.join(','))].join('\n'),
      'utf8',
    );
    return { originalname: 'statement.csv', size: buffer.length, buffer };
  };
  const code = (n: number) => `Salary PAY-${String(n).padStart(4, '0')}`;
  const paid = (
    ref: string,
    n: number,
    amount: string,
    date = '2026-12-01',
  ) => [ref, date, amount, code(n), '', '', ''];
  const failed = (
    ref: string,
    n: number,
    amount: string,
    reason = 'Account closed',
  ) => [ref, '2026-12-01', amount, code(n), 'Failed', reason, ''];
  const returned = (
    ref: string,
    n: number,
    amount: string,
    original: string,
  ) => [
    ref,
    '2026-12-02',
    amount,
    code(n),
    'Returned',
    'Bank rejected',
    original,
  ];

  type Slip = { id: string; locked?: ReturnType<typeof lockedRow> };
  /** The payslips of the statement by code, the earlier payments by `payslipId:reference`, the return targets likewise. */
  function world(
    h: Harness,
    slips: Record<number, Slip>,
    disb: {
      earlier?: Record<string, 'PAID' | 'FAILED' | 'REVERSED'>;
      targets?: Record<
        string,
        { id: string; status: 'PAID' | 'REVERSED'; amountPaise: number }
      >;
    } = {},
  ) {
    const byId = new Map(
      Object.entries(slips).map(([c, s]) => [
        s.id,
        s.locked ?? lockedRow({ code: Number(c) }),
      ]),
    );
    h.db.payslip.findFirst.mockImplementation(
      async ({ where }: { where: { AND: [{ code: number }] } }) => {
        const slip = slips[where.AND[0].code];
        return slip ? { id: slip.id, user: { name: 'Deepa' } } : null;
      },
    );
    h.db.payslip.findUniqueOrThrow.mockImplementation(
      async ({
        where,
        select,
      }: {
        where: { id: string };
        select: Record<string, unknown>;
      }) =>
        select.archivedAt
          ? { code: 7, month: OCT, archivedAt: null, user: { name: 'Deepa' } }
          : byId.get(where.id),
    );
    h.db.$queryRaw.mockImplementation(async (_s: unknown, id: string) => [
      byId.get(id),
    ]);
    h.db.payslipDisbursement.findFirst.mockImplementation(
      async ({
        where,
      }: {
        where: { payslipId: string; reference: string; status?: unknown };
      }) => {
        const key = `${where.payslipId}:${where.reference}`;
        if (where.status) return disb.targets?.[key] ?? null;
        const status = disb.earlier?.[key];
        return status ? { status } : null;
      },
    );
    h.db.payslipDisbursement.create.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) =>
        paymentRow({
          status: data.status,
          amountPaise: data.amountPaise,
          reference: data.reference,
          paidOn: data.paidOn,
          failureReason: data.failureReason,
        }),
    );
    h.db.payslipDisbursement.updateMany.mockResolvedValue({ count: 1 });
    h.db.payslipDisbursement.findUniqueOrThrow.mockResolvedValue(
      paymentRow({ status: 'REVERSED', reverseReason: 'Bank rejected' }),
    );
  }
  const net = (grossPaise: number, disbursedPaise = 0) =>
    lockedRow({ grossPaise, disbursedPaise });
  const quietLog = () =>
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});

  describe('reading the file', () => {
    it('is a 400 with no file', async () => {
      const h = harness();
      await expect(
        h.service.statementPreview(CALLER, undefined),
      ).rejects.toThrow(new BadRequestException('Choose a CSV or Excel file.'));
      await expect(
        h.service.statementImport(CALLER, undefined),
      ).rejects.toThrow('Choose a CSV or Excel file.');
    });

    it('turns an unreadable file and a missing column into a 400 with the reader sentence', async () => {
      const h = harness();
      const empty = { originalname: 'a.csv', size: 0, buffer: Buffer.from('') };
      await expect(h.service.statementPreview(CALLER, empty)).rejects.toThrow(
        BadRequestException,
      );
      const noColumns = {
        originalname: 'a.csv',
        size: 9,
        buffer: Buffer.from('Foo,Bar\n1,2\n'),
      };
      await expect(
        h.service.statementPreview(CALLER, noColumns),
      ).rejects.toThrow(
        new BadRequestException(
          'The statement needs these columns: Reference, Date, Amount, Narration.',
        ),
      );
    });

    it('rethrows an error that is not a file problem unchanged', async () => {
      const h = harness();
      const broken = {
        originalname: 'a.csv',
        size: 1,
        get buffer(): Buffer {
          throw new TypeError('boom');
        },
      };
      const failure = await h.service
        .statementPreview(CALLER, broken)
        .catch((e: unknown) => e);
      expect(failure).toBeInstanceOf(TypeError);
      expect(failure).not.toBeInstanceOf(BadRequestException);
    });

    it('lists a line the parser refused as an error line with its problem', async () => {
      const h = harness();
      world(h, { 7: { id: 'slip-7' } });
      const res = await h.service.statementPreview(
        CALLER,
        file([['', '2026-12-01', '10', code(7), '', '', '']]),
      );
      expect(res.errorCount).toBe(1);
      expect(res.lines[0]).toMatchObject({
        outcome: 'ERROR',
        message: 'The reference is empty.',
        line: 2,
      });
      expect(h.db.payslip.findFirst).not.toHaveBeenCalled();
    });
  });

  describe('dry run', () => {
    it('writes nothing and reports every kind of line in the summary', async () => {
      const h = harness();
      world(
        h,
        {
          7: { id: 'slip-7', locked: net(100000) },
          8: { id: 'slip-8', locked: net(100000) },
          9: { id: 'slip-9', locked: net(100000) },
          10: { id: 'slip-10', locked: net(100000) },
        },
        {
          earlier: { 'slip-10:U4': 'PAID' },
          targets: {
            'slip-9:U9': { id: 'd9', status: 'PAID', amountPaise: 50000 },
          },
        },
      );
      const res = await h.service.statementPreview(
        CALLER,
        file([
          paid('u1', 7, '1000'),
          failed('f1', 8, '300'),
          returned('r1', 9, '500', 'u9'),
          paid('u4', 10, '1000'),
          paid('u5', 99, '1000'),
        ]),
      );
      expect(res).toMatchObject({
        dryRun: true,
        matchedCount: 3,
        matchedPaise: 100000,
        failedCount: 1,
        returnedCount: 1,
        alreadyRecordedCount: 1,
        errorCount: 1,
      });
      expect(res.lines.map((l) => l.outcome)).toEqual([
        'MATCHED',
        'MATCHED',
        'MATCHED',
        'ALREADY_RECORDED',
        'ERROR',
      ]);
      expect(res.lines[0]).toMatchObject({
        employee: 'Deepa',
        reference: 'U1',
        paidOn: '2026-12-01',
        amountPaise: 100000,
        payslipCode: 7,
        kind: 'PAID',
      });
      expect(res.lines[4].message).toBe(
        'There is no payslip PAY-0099 in force.',
      );
      expect(h.db.$transaction).not.toHaveBeenCalled();
      expect(h.db.payslipDisbursement.create).not.toHaveBeenCalled();
      expect(h.db.payslipDisbursement.updateMany).not.toHaveBeenCalled();
      expect(h.db.payslip.update).not.toHaveBeenCalled();
      expect(h.db.$queryRaw).not.toHaveBeenCalled();
      expect(createNotifications).not.toHaveBeenCalled();
    });

    it('finds the payslip only in the caller scope and in force', async () => {
      const h = harness();
      world(h, {});
      const res = await h.service.statementPreview(
        { ...CALLER, role: 'MANAGER' },
        file([paid('u1', 7, '10')]),
      );
      expect(h.db.payslip.findFirst).toHaveBeenCalledWith({
        where: { AND: [{ code: 7 }, { id: { in: [] } }, { archivedAt: null }] },
        select: expect.any(Object),
      });
      expect(res.lines[0]).toMatchObject({
        outcome: 'ERROR',
        message: 'There is no payslip PAY-0007 in force.',
        employee: null,
      });
      const h2 = harness();
      world(h2, {});
      await h2.service.statementPreview(CALLER, file([paid('u1', 7, '10')]));
      expect(h2.db.payslip.findFirst.mock.calls[0][0].where.AND).toEqual([
        { code: 7 },
        { user: { agencyId: AGENCY } },
        { archivedAt: null },
      ]);
    });

    it('makes a repeated reference for one payslip in the file an error line', async () => {
      const h = harness();
      world(h, { 7: { id: 'slip-7', locked: net(100000) } });
      const res = await h.service.statementPreview(
        CALLER,
        file([paid('u1', 7, '1000'), paid('u1', 7, '1000')]),
      );
      expect(res.lines[0].outcome).toBe('MATCHED');
      expect(res.lines[1]).toMatchObject({
        outcome: 'ERROR',
        message:
          'This reference is repeated for the same payslip in this file.',
      });
    });

    it('keys a return on the reference of the payment taken back, not on its own', async () => {
      const h = harness();
      world(h, { 7: { id: 'slip-7', locked: net(100000) } });
      const res = await h.service.statementPreview(
        CALLER,
        file([
          paid('u1', 7, '1000'),
          returned('r1', 7, '1000', 'u1'),
          returned('r2', 7, '1000', 'u1'),
        ]),
      );
      expect(res.lines.map((l) => l.outcome)).toEqual([
        'MATCHED',
        'MATCHED',
        'ERROR',
      ]);
      expect(res.lines[2].message).toContain('repeated');
    });

    it('claims the balance only for a matched line: a refused amount leaves it for the next line', async () => {
      const h = harness();
      world(h, { 7: { id: 'slip-7', locked: net(100000) } });
      const res = await h.service.statementPreview(
        CALLER,
        file([paid('u1', 7, '600'), paid('u2', 7, '1000')]),
      );
      expect(res.lines[0]).toMatchObject({
        outcome: 'ERROR',
        message: `The amount is ${formatRupees(60000)} but ${formatRupees(100000)} is owed on PAY-0007.`,
      });
      expect(res.lines[1].outcome).toBe('MATCHED');
      expect(res.matchedPaise).toBe(100000);
    });

    it('says already paid in full when the claimed balance leaves nothing', async () => {
      const h = harness();
      world(h, { 7: { id: 'slip-7', locked: net(100000) } });
      const res = await h.service.statementPreview(
        CALLER,
        file([paid('u1', 7, '1000'), paid('u2', 7, '1')]),
      );
      expect(res.lines[1]).toMatchObject({
        outcome: 'ERROR',
        message: 'PAY-0007 is already paid in full.',
      });
    });

    it('matches a return to a payment paid earlier in the same file, and refuses a different amount', async () => {
      const h = harness();
      world(h, { 7: { id: 'slip-7', locked: net(100000) } });
      const ok = await h.service.statementPreview(
        CALLER,
        file([paid('u1', 7, '1000'), returned('r1', 7, '1000', 'u1')]),
      );
      expect(ok.lines[1]).toMatchObject({ outcome: 'MATCHED', message: null });
      expect(ok.returnedCount).toBe(1);
      const part = await h.service.statementPreview(
        CALLER,
        file([paid('u1', 7, '1000'), returned('r1', 7, '400', 'u1')]),
      );
      expect(part.lines[1]).toMatchObject({
        outcome: 'ERROR',
        message: `The return is ${formatRupees(40000)} but the payment was ${formatRupees(100000)}. Reverse it by hand if only part came back.`,
      });
    });

    it('is an error line for a return whose payment is nowhere', async () => {
      const h = harness();
      world(h, { 7: { id: 'slip-7', locked: net(100000) } });
      const res = await h.service.statementPreview(
        CALLER,
        file([returned('r1', 7, '1000', 'u1')]),
      );
      expect(res.lines[0]).toMatchObject({
        outcome: 'ERROR',
        message:
          'There is no paid payment with reference U1 on PAY-0007 to take back.',
      });
    });
  });

  describe('the judge of one line', () => {
    it.each([
      [
        'REVERSED',
        'This reference was recorded and then reversed. Record it by hand if the bank paid it again.',
      ],
      [
        'FAILED',
        'This reference was recorded as a failed payment. Record the payment by hand if the bank paid it.',
      ],
      ['PAID', 'This reference is already recorded for this payslip.'],
    ] as const)(
      'reports an earlier %s row with the reference as already recorded',
      async (status, message) => {
        const h = harness();
        world(
          h,
          { 7: { id: 'slip-7', locked: net(100000) } },
          {
            earlier: { 'slip-7:U1': status },
          },
        );
        const res = await h.service.statementImport(
          CALLER,
          file([paid('u1', 7, '1000')]),
        );
        expect(res.lines[0]).toMatchObject({
          outcome: 'ALREADY_RECORDED',
          message,
        });
        expect(res.alreadyRecordedCount).toBe(1);
        expect(h.db.payslipDisbursement.create).not.toHaveBeenCalled();
        // The earlier-row lookup is by payslip and reference only.
        expect(h.db.payslipDisbursement.findFirst).toHaveBeenCalledWith({
          where: { payslipId: 'slip-7', reference: 'U1' },
          select: { status: true },
        });
      },
    );

    it('needs a PAID line to equal the owed balance exactly', async () => {
      const h = harness();
      world(h, { 7: { id: 'slip-7', locked: net(100000) } });
      const res = await h.service.statementPreview(
        CALLER,
        file([
          paid('u1', 7, '999.99'),
          paid('u2', 7, '1000.01'),
          paid('u3', 7, '1000'),
        ]),
      );
      expect(res.lines[0].message).toBe(
        `The amount is ${formatRupees(99999)} but ${formatRupees(100000)} is owed on PAY-0007.`,
      );
      expect(res.lines[1].outcome).toBe('ERROR');
      expect(res.lines[2].outcome).toBe('MATCHED');
    });

    it('says already paid in full for a payslip with no net pay or no balance left', async () => {
      const h = harness();
      world(h, {
        7: { id: 'slip-7', locked: net(0) },
        8: { id: 'slip-8', locked: net(100000, 100000) },
      });
      const res = await h.service.statementPreview(
        CALLER,
        file([paid('u1', 7, '10'), paid('u2', 8, '10')]),
      );
      expect(res.lines[0].message).toBe('PAY-0007 is already paid in full.');
      expect(res.lines[1].message).toBe('PAY-0008 is already paid in full.');
    });

    it('refuses a payslip that is not approved, a day in the future and a day before the month', async () => {
      const h = harness();
      world(h, {
        7: { id: 'slip-7', locked: lockedRow({ approvedAt: null }) },
        8: { id: 'slip-8', locked: net(100000) },
      });
      const res = await h.service.statementPreview(
        CALLER,
        file([
          paid('u1', 7, '10'),
          paid('u2', 8, '1000', '2026-12-06'),
          paid('u3', 8, '1000', '2026-09-30'),
        ]),
      );
      expect(res.lines.map((l) => l.message)).toEqual([
        'PAY-0007 has not been approved for payment yet.',
        "The date can't be in the future.",
        "The date can't be before the month this payslip is for.",
      ]);
    });

    it('lets a FAILED line carry any amount up to the net pay, and refuses one above it', async () => {
      const h = harness();
      world(h, { 7: { id: 'slip-7', locked: net(100000, 90000) } });
      const res = await h.service.statementPreview(
        CALLER,
        file([failed('f1', 7, '1000'), failed('f2', 7, '1000.01')]),
      );
      expect(res.lines[0]).toMatchObject({
        outcome: 'MATCHED',
        kind: 'FAILED',
      });
      expect(res.lines[1]).toMatchObject({
        outcome: 'ERROR',
        message: "The amount is more than this payslip's net pay.",
      });
    });

    it('refuses a return that is not the amount of the payment (409 sentence)', async () => {
      const h = harness();
      world(
        h,
        { 7: { id: 'slip-7', locked: net(100000) } },
        {
          targets: {
            'slip-7:U1': { id: 'd1', status: 'PAID', amountPaise: 50000 },
          },
        },
      );
      const res = await h.service.statementPreview(
        CALLER,
        file([returned('r1', 7, '400', 'u1')]),
      );
      expect(res.lines[0].message).toBe(
        `The return is ${formatRupees(40000)} but the payment was ${formatRupees(50000)}. Reverse it by hand if only part came back.`,
      );
    });

    it('reports a return of a payment already reversed as already recorded', async () => {
      const h = harness();
      world(
        h,
        { 7: { id: 'slip-7', locked: net(100000) } },
        {
          targets: {
            'slip-7:U1': { id: 'd1', status: 'REVERSED', amountPaise: 50000 },
          },
        },
      );
      const res = await h.service.statementPreview(
        CALLER,
        file([returned('r1', 7, '500', 'u1')]),
      );
      expect(res.lines[0]).toMatchObject({
        outcome: 'ALREADY_RECORDED',
        message: 'This payment was already reversed.',
      });
      expect(res.alreadyRecordedCount).toBe(1);
    });

    it('looks a return target up by payslip and original reference among paid and reversed rows, newest first', async () => {
      const h = harness();
      world(h, { 7: { id: 'slip-7', locked: net(100000) } });
      await h.service.statementPreview(
        CALLER,
        file([returned('r1', 7, '500', 'u1')]),
      );
      expect(h.db.payslipDisbursement.findFirst).toHaveBeenCalledWith({
        where: {
          payslipId: 'slip-7',
          reference: 'U1',
          status: { in: ['PAID', 'REVERSED'] },
        },
        orderBy: { createdAt: 'desc' },
        select: { id: true, status: true, amountPaise: true },
      });
    });
  });

  describe('real import', () => {
    it('records a matched PAID line under the payslip lock, in its own transaction', async () => {
      const h = harness();
      world(h, { 7: { id: 'slip-7', locked: net(100000) } });
      const res = await h.service.statementImport(
        CALLER,
        file([paid('u1', 7, '1000')]),
      );
      expect(res).toMatchObject({
        dryRun: false,
        matchedCount: 1,
        matchedPaise: 100000,
      });
      expect(res.lines[0].outcome).toBe('RECORDED');
      expect(h.db.$transaction).toHaveBeenCalledTimes(1);
      expect(h.db.$queryRaw.mock.calls[0].slice(1)).toEqual(['slip-7', true]);
      expect(
        h.db.payslipDisbursement.create.mock.calls[0][0].data,
      ).toMatchObject({
        payslipId: 'slip-7',
        status: 'PAID',
        amountPaise: 100000,
        reference: 'U1',
        paidOn: new Date('2026-12-01T00:00:00.000Z'),
        failureReason: null,
        recordedById: ME,
      });
      expect(h.db.payslip.update).toHaveBeenCalledTimes(1);
      expect(createNotifications).not.toHaveBeenCalled();
    });

    it('records a refused payment as FAILED with the bank reason and tells the people after the commit', async () => {
      const h = harness();
      world(h, { 7: { id: 'slip-7', locked: net(100000, 90000) } });
      h.db.user.findMany.mockResolvedValue([{ id: 'u-a' }]);
      const res = await h.service.statementImport(
        CALLER,
        file([failed('f1', 7, '300', 'Account closed')]),
      );
      expect(res.lines[0]).toMatchObject({
        outcome: 'RECORDED',
        kind: 'FAILED',
      });
      expect(
        h.db.payslipDisbursement.create.mock.calls[0][0].data,
      ).toMatchObject({
        status: 'FAILED',
        amountPaise: 30000,
        failureReason: 'Account closed',
        events: {
          create: { toStatus: 'FAILED', note: 'Account closed', byId: ME },
        },
      });
      expect(vi.mocked(createNotifications).mock.calls[0][1][0]).toMatchObject({
        userId: 'u-a',
        kind: 'DISBURSEMENT_FAILED',
      });
    });

    it('reverses the matched payment for a returned line with the bank reason', async () => {
      const h = harness();
      world(
        h,
        { 7: { id: 'slip-7', locked: net(100000) } },
        {
          targets: {
            'slip-7:U1': { id: 'd1', status: 'PAID', amountPaise: 50000 },
          },
        },
      );
      h.db.user.findMany.mockResolvedValue([{ id: 'u-a' }]);
      const res = await h.service.statementImport(
        CALLER,
        file([returned('r1', 7, '500', 'u1')]),
      );
      expect(res.lines[0]).toMatchObject({
        outcome: 'RECORDED',
        kind: 'RETURNED',
      });
      expect(res.returnedCount).toBe(1);
      expect(h.db.payslipDisbursement.updateMany).toHaveBeenCalledWith({
        where: { id: 'd1', status: 'PAID' },
        data: {
          status: 'REVERSED',
          reverseReason: 'Bank rejected',
          reversedAt: NOW,
          reversedById: ME,
        },
      });
      // The line's payslip is locked in force first, then the reversal locks it again without that demand.
      expect(h.db.$queryRaw.mock.calls.map((c) => c[2])).toEqual([true, false]);
      expect(vi.mocked(createNotifications).mock.calls[0][1][0].kind).toBe(
        'DISBURSEMENT_REVERSED',
      );
    });

    it('has no in-file shortcut: a return before its payment was recorded is an error line', async () => {
      const h = harness();
      world(h, { 7: { id: 'slip-7', locked: net(100000) } });
      const res = await h.service.statementImport(
        CALLER,
        file([paid('u1', 7, '1000'), returned('r1', 7, '1000', 'u1')]),
      );
      expect(res.lines[0].outcome).toBe('RECORDED');
      expect(res.lines[1]).toMatchObject({
        outcome: 'ERROR',
        message:
          'There is no paid payment with reference U1 on PAY-0007 to take back.',
      });
    });

    it('goes on after a line that fails with an HTTP exception, each line in its own transaction', async () => {
      const h = harness();
      world(h, { 8: { id: 'slip-8', locked: net(100000) } });
      const res = await h.service.statementImport(
        CALLER,
        file([paid('u1', 7, '10'), paid('u2', 8, '1000')]),
      );
      expect(res.lines.map((l) => l.outcome)).toEqual(['ERROR', 'RECORDED']);
      expect(res.lines[0].message).toBe(
        'There is no payslip PAY-0007 in force.',
      );
      expect(h.db.$transaction).toHaveBeenCalledTimes(2);
      expect(h.db.$queryRaw).toHaveBeenCalledTimes(1);
    });

    it('reports a database error as a retryable line, logs only the error name, and goes on', async () => {
      const h = harness();
      world(h, { 8: { id: 'slip-8', locked: net(100000) } });
      const base = h.db.payslip.findFirst.getMockImplementation();
      const boom = new Error('connection string secret');
      boom.name = 'PrismaClientKnownRequestError';
      h.db.payslip.findFirst.mockImplementation(
        async (args: { where: { AND: [{ code: number }] } }) => {
          if (args.where.AND[0].code === 7) throw boom;
          return base?.(args);
        },
      );
      const log = quietLog();
      const res = await h.service.statementImport(
        CALLER,
        file([paid('u1', 7, '10'), paid('u2', 8, '1000')]),
      );
      expect(res.lines[0]).toMatchObject({
        outcome: 'ERROR',
        message:
          'Could not record this line. Upload the same file again; lines already recorded are skipped.',
      });
      expect(res.lines[1].outcome).toBe('RECORDED');
      expect(log).toHaveBeenCalledTimes(1);
      const text = String(log.mock.calls[0][0]);
      expect(text).toContain('Statement line 2');
      expect(text).toContain('PrismaClientKnownRequestError');
      expect(text).not.toContain('secret');
    });

    it('reports a thrown non-Error as an unknown error', async () => {
      const h = harness();
      world(h, {});
      h.db.payslip.findFirst.mockRejectedValue('plain string');
      const log = quietLog();
      const res = await h.service.statementImport(
        CALLER,
        file([paid('u1', 7, '10')]),
      );
      expect(res.errorCount).toBe(1);
      expect(String(log.mock.calls[0][0])).toContain('unknown error');
    });
  });
});

describe('PayrollDisbursementsService.approve (T-902, D-339, T-1022)', () => {
  const open = [
    { id: SLIP, generatedById: ME },
    { id: SLIP_B, generatedById: OTHER },
  ];

  it('is a 400 with neither a month nor payslips, and reads nothing', async () => {
    const h = harness();
    await expect(h.service.approve(CALLER, {})).rejects.toThrow(
      new BadRequestException('Choose a month or some payslips.'),
    );
    await expect(h.service.approve(CALLER, { payslipIds: [] })).rejects.toThrow(
      'Choose a month or some payslips.',
    );
    expect(h.db.payslip.findMany).not.toHaveBeenCalled();
  });

  it('reads the unapproved payslips in force of the month, in scope, with the batch limit', async () => {
    const h = harness();
    h.db.payslip.findMany.mockResolvedValue([]);
    h.db.payslip.updateManyAndReturn.mockResolvedValue([]);
    await h.service.approve(CALLER, { month: '2026-10' });
    expect(h.db.payslip.findMany).toHaveBeenCalledWith({
      where: {
        AND: [
          { user: { agencyId: AGENCY } },
          { archivedAt: null, approvedAt: null, month: OCT },
        ],
      },
      select: {
        id: true,
        generatedById: true,
        approvedAt: true,
        grossPaise: true,
        earningsPaise: true,
        unpaidLeavePaise: true,
        deductionsPaise: true,
      },
      take: 5001,
    });
    expect(h.settings.get).toHaveBeenCalledWith(
      'payroll.requireSecondApprover',
      AGENCY,
    );
  });

  it('names the payslips and ignores the month when ids are given', async () => {
    const h = harness();
    h.db.payslip.findMany.mockResolvedValue([
      { id: SLIP, generatedById: OTHER, approvedAt: null },
    ]);
    h.db.payslip.updateManyAndReturn.mockResolvedValue([{ id: SLIP }]);
    await h.service.approve(CALLER, {
      month: '2026-10',
      payslipIds: [SLIP, SLIP],
    });
    expect(h.db.payslip.findMany.mock.calls[0][0].where.AND[1]).toEqual({
      archivedAt: null,
      id: { in: [SLIP] },
    });
  });

  it('is a 404 when a named payslip is missing, voided or out of scope, and writes nothing', async () => {
    const h = harness();
    h.db.payslip.findMany.mockResolvedValue([
      { id: SLIP, generatedById: OTHER, approvedAt: null },
    ]);
    await expect(
      h.service.approve(CALLER, { payslipIds: [SLIP, SLIP_B] }),
    ).rejects.toThrow(new NotFoundException('This payslip was not found.'));
    expect(h.db.payslip.updateManyAndReturn).not.toHaveBeenCalled();
  });

  it('skips a named payslip that is already approved without failing', async () => {
    const h = harness();
    h.db.payslip.findMany.mockResolvedValue([
      { id: SLIP, generatedById: OTHER, approvedAt: NOW },
    ]);
    h.db.payslip.updateManyAndReturn.mockResolvedValue([]);
    expect(await h.service.approve(CALLER, { payslipIds: [SLIP] })).toEqual({
      approved: 0,
      needOtherApprover: 0,
    });
  });

  it('is a 422 with a log line when the month holds more than the batch limit', async () => {
    const h = harness();
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    h.db.payslip.findMany.mockResolvedValue(
      Array.from({ length: 5001 }, (_, i) => ({
        id: `p${i}`,
        generatedById: OTHER,
        approvedAt: null,
      })),
    );
    await expect(
      h.service.approve(CALLER, { month: '2026-10' }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(warn).toHaveBeenCalledOnce();
    expect(h.db.payslip.updateManyAndReturn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('leaves the payslips the caller ran to someone else and counts them', async () => {
    const h = harness();
    h.db.payslip.findMany.mockResolvedValue(open);
    h.db.payslip.updateManyAndReturn.mockResolvedValue([{ id: SLIP_B }]);
    const res = await h.service.approve(CALLER, { month: '2026-10' });
    expect(res).toEqual({ approved: 1, needOtherApprover: 1 });
    expect(h.db.payslip.updateManyAndReturn).toHaveBeenCalledWith({
      where: { id: { in: [SLIP_B] }, archivedAt: null, approvedAt: null },
      data: { approvedAt: NOW, approvedById: ME },
      select: { id: true },
    });
    expect(h.db.payslipApprovalEvent.createMany).toHaveBeenCalledWith({
      data: [{ payslipId: SLIP_B, byId: ME }],
    });
  });

  it('lets the Owner approve a payslip they ran, unless the agency needs a second approver', async () => {
    const h = harness(false);
    h.db.payslip.findMany.mockResolvedValue(open);
    h.db.payslip.updateManyAndReturn.mockResolvedValue(
      open.map(({ id }) => ({ id })),
    );
    expect(await h.service.approve(OWNER, { month: '2026-10' })).toEqual({
      approved: 2,
      needOtherApprover: 0,
    });
    const strict = harness(true);
    strict.db.payslip.findMany.mockResolvedValue(open);
    strict.db.payslip.updateManyAndReturn.mockResolvedValue([{ id: SLIP_B }]);
    expect(await strict.service.approve(OWNER, { month: '2026-10' })).toEqual({
      approved: 1,
      needOtherApprover: 1,
    });
  });

  describe('with the set the approver confirmed (T-2508, D-22508b)', () => {
    const money = { earningsPaise: 0, unpaidLeavePaise: 0 };
    const rows = [
      {
        id: SLIP,
        generatedById: OTHER,
        grossPaise: 100_000,
        deductionsPaise: 10_000,
        ...money,
      },
      {
        id: SLIP_B,
        generatedById: OTHER,
        grossPaise: 50_000,
        deductionsPaise: 0,
        ...money,
      },
      // Run by the caller: not in the confirmed set.
      {
        id: USER_1,
        generatedById: ME,
        grossPaise: 1,
        deductionsPaise: 0,
        ...money,
      },
    ];

    it('approves it when the count and the net pay are still the same', async () => {
      const h = harness();
      h.db.payslip.findMany.mockResolvedValue(rows);
      h.db.payslip.updateManyAndReturn.mockResolvedValue([
        { id: SLIP },
        { id: SLIP_B },
      ]);
      expect(
        await h.service.approve(CALLER, {
          month: '2026-10',
          expected: { count: 2, netPaise: 140_000 },
        }),
      ).toEqual({ approved: 2, needOtherApprover: 1 });
    });

    it.each([
      ['another count', { count: 3, netPaise: 140_000 }],
      ['another amount', { count: 2, netPaise: 139_999 }],
    ])('is a 409 with %s, and approves nothing', async (_, expected) => {
      const h = harness();
      h.db.payslip.findMany.mockResolvedValue(rows);
      await expect(
        h.service.approve(CALLER, { month: '2026-10', expected }),
      ).rejects.toThrow(
        new ConflictException(
          'The payslips waiting for approval changed since you opened this page. Check them and approve again.',
        ),
      );
      expect(h.db.payslip.updateManyAndReturn).not.toHaveBeenCalled();
      expect(h.db.payslipApprovalEvent.createMany).not.toHaveBeenCalled();
    });
  });

  it('counts and logs only the rows it really approved when another approver won the race', async () => {
    const h = harness();
    h.db.payslip.findMany.mockResolvedValue([
      { id: SLIP_B, generatedById: OTHER },
      { id: USER_1, generatedById: OTHER },
    ]);
    h.db.payslip.updateManyAndReturn.mockResolvedValue([{ id: SLIP_B }]);
    const res = await h.service.approve(CALLER, { month: '2026-10' });
    expect(res.approved).toBe(1);
    expect(h.db.payslipApprovalEvent.createMany.mock.calls[0][0].data).toEqual([
      { payslipId: SLIP_B, byId: ME },
    ]);
  });

  it('approves nothing and writes no event when nothing is open', async () => {
    const h = harness();
    h.db.payslip.findMany.mockResolvedValue([]);
    h.db.payslip.updateManyAndReturn.mockResolvedValue([]);
    expect(await h.service.approve(CALLER, { month: '2026-10' })).toEqual({
      approved: 0,
      needOtherApprover: 0,
    });
    expect(h.db.payslipApprovalEvent.createMany).toHaveBeenCalledWith({
      data: [],
    });
  });
});

describe('PayrollDisbursementsService.revoke (T-1022, D-1121)', () => {
  const revokeDto = (ids: string[]) =>
    ({ payslipIds: ids, reason: 'Wrong amount' }) as RevokePayslipApprovalDto;

  it('is a 404 when any payslip is outside the scope or archived, and opens no transaction', async () => {
    const h = harness();
    h.db.payslip.findMany.mockResolvedValue([{ id: SLIP }]);
    await expect(
      h.service.revoke(CALLER, revokeDto([SLIP, SLIP_B])),
    ).rejects.toThrow(new NotFoundException('Payslip not found.'));
    expect(h.db.payslip.findMany).toHaveBeenCalledWith({
      where: {
        AND: [
          { user: { agencyId: AGENCY } },
          { archivedAt: null },
          { id: { in: [SLIP, SLIP_B] } },
        ],
      },
      select: { id: true },
    });
    expect(h.db.$transaction).not.toHaveBeenCalled();
  });

  it('asks a Manager for nothing: their scope matches no payslip', async () => {
    const h = harness();
    h.db.payslip.findMany.mockResolvedValue([]);
    await expect(
      h.service.revoke({ ...CALLER, role: 'MANAGER' }, revokeDto([SLIP])),
    ).rejects.toThrow(NotFoundException);
    expect(h.db.payslip.findMany.mock.calls[0][0].where.AND[0]).toEqual({
      id: { in: [] },
    });
  });

  it('refuses a payslip that is not approved, naming its code', async () => {
    const h = harness();
    h.db.payslip.findMany.mockResolvedValue([{ id: SLIP }]);
    h.db.$queryRaw.mockResolvedValue([lockedRow({ approvedAt: null })]);
    await expect(h.service.revoke(CALLER, revokeDto([SLIP]))).rejects.toThrow(
      new ConflictException('PAY-0007 is not approved for payment.'),
    );
    expect(h.db.payslip.updateManyAndReturn).not.toHaveBeenCalled();
  });

  it('refuses a payslip with any payment row, whatever its status, and changes nothing', async () => {
    const h = harness();
    h.db.payslip.findMany.mockResolvedValue([{ id: SLIP }, { id: SLIP_B }]);
    h.db.$queryRaw.mockResolvedValue([lockedRow()]);
    h.db.payslipDisbursement.count
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(1);
    await expect(
      h.service.revoke(CALLER, revokeDto([SLIP, SLIP_B])),
    ).rejects.toThrow(
      new ConflictException(
        'PAY-0007 has a bank payment recorded, so its approval can no longer be revoked.',
      ),
    );
    expect(h.db.payslipDisbursement.count).toHaveBeenNthCalledWith(1, {
      where: { payslipId: SLIP },
    });
    expect(h.db.payslip.updateManyAndReturn).not.toHaveBeenCalled();
    expect(h.db.payslipApprovalEvent.createMany).not.toHaveBeenCalled();
  });

  it('clears the approval and writes one REVOKED event with the reason per payslip', async () => {
    const h = harness();
    h.db.payslip.findMany.mockResolvedValue([{ id: SLIP }, { id: SLIP_B }]);
    h.db.$queryRaw.mockResolvedValue([lockedRow()]);
    h.db.payslip.updateManyAndReturn.mockResolvedValue([
      { id: SLIP },
      { id: SLIP_B },
    ]);
    const res = await h.service.revoke(CALLER, revokeDto([SLIP_B, SLIP, SLIP]));
    expect(res).toEqual({ revoked: 2 });
    // Duplicate ids are asked once, and locked in id order.
    expect(h.db.payslip.findMany.mock.calls[0][0].where.AND[2]).toEqual({
      id: { in: [SLIP, SLIP_B] },
    });
    expect(h.db.$queryRaw.mock.calls.map((c) => c[1])).toEqual([SLIP, SLIP_B]);
    expect(h.db.payslip.updateManyAndReturn).toHaveBeenCalledWith({
      where: {
        id: { in: [SLIP, SLIP_B] },
        archivedAt: null,
        approvedAt: { not: null },
      },
      data: { approvedAt: null, approvedById: null },
      select: { id: true },
    });
    expect(h.db.payslipApprovalEvent.createMany).toHaveBeenCalledWith({
      data: [
        { payslipId: SLIP, byId: ME, kind: 'REVOKED', reason: 'Wrong amount' },
        {
          payslipId: SLIP_B,
          byId: ME,
          kind: 'REVOKED',
          reason: 'Wrong amount',
        },
      ],
    });
  });
});
