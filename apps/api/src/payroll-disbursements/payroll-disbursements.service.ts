import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  canApprovePayslip,
  disbursementExceptionOf,
  disbursementStateOf,
  netPayPaise,
  type DisbursementState,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { payslipScope } from '../common/data-scope.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { Prisma } from '../generated/prisma/client.js';
import { monthBounds } from '../payroll/payroll.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ApprovePayslipsDto } from './dto/approve-payslips.dto.js';
import type { BatchDisbursementDto } from './dto/batch-disbursement.dto.js';
import type { ListDisbursementsQuery } from './dto/list-disbursements.query.js';
import type { ListReconciliationQuery } from './dto/list-reconciliation.query.js';
import type {
  ApprovePayslipsResponse,
  BatchDisbursementResponse,
  DisbursementPage,
  DisbursementResponse,
  ReconciliationPage,
  ReconciliationRow,
} from './dto/payroll-disbursement.response.js';
import type { RecordDisbursementDto } from './dto/record-disbursement.dto.js';
import type { ReverseDisbursementDto } from './dto/reverse-disbursement.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId'>;

/** Most payslips one approval touches; a larger month is approved by approving again. */
const MAX_APPROVE_BATCH = 5000;

const PAYSLIP_NOT_FOUND = 'This payslip was not found.';
const DISBURSEMENT_NOT_FOUND = 'This payment was not found.';

const DISBURSEMENT_SELECT = {
  id: true,
  payslipId: true,
  status: true,
  amountPaise: true,
  reference: true,
  paidOn: true,
  failureReason: true,
  reverseReason: true,
  reversedAt: true,
  createdAt: true,
  recordedBy: { select: { id: true, name: true } },
  reversedBy: { select: { id: true, name: true } },
} satisfies Prisma.PayslipDisbursementSelect;

type DisbursementRow = Prisma.PayslipDisbursementGetPayload<{
  select: typeof DISBURSEMENT_SELECT;
}>;

function toResponse(row: DisbursementRow): DisbursementResponse {
  const { paidOn, reversedAt, createdAt, ...fields } = row;
  return {
    ...fields,
    paidOn: fromDbDate(paidOn),
    reversedAt: reversedAt?.toISOString() ?? null,
    createdAt: createdAt.toISOString(),
  };
}

const RECONCILIATION_SELECT = {
  id: true,
  code: true,
  month: true,
  weekStart: true,
  grossPaise: true,
  earningsPaise: true,
  unpaidLeavePaise: true,
  deductionsPaise: true,
  disbursedPaise: true,
  disbursementState: true,
  approvedAt: true,
  generatedById: true,
  approvedBy: { select: { id: true, name: true } },
  failedDisbursements: true,
  reversedDisbursements: true,
  user: { select: { id: true, name: true } },
} satisfies Prisma.PayslipSelect;

type ReconciliationSource = Prisma.PayslipGetPayload<{
  select: typeof RECONCILIATION_SELECT;
}>;

function toRow(row: ReconciliationSource, caller: Caller): ReconciliationRow {
  const netPaise = netPayPaise(row);
  return {
    id: row.id,
    code: row.code,
    employee: row.user,
    month: row.month.toISOString().slice(0, 7),
    weekStart: fromDbDate(row.weekStart),
    netPaise,
    disbursedPaise: row.disbursedPaise,
    balancePaise: Math.max(0, netPaise - row.disbursedPaise),
    state: row.disbursementState,
    exception: disbursementExceptionOf({
      state: row.disbursementState,
      failedCount: row.failedDisbursements,
      reversedCount: row.reversedDisbursements,
    }),
    approvedAt: row.approvedAt?.toISOString() ?? null,
    approvedBy: row.approvedBy,
    canApprove:
      row.approvedAt === null && canApprovePayslip(caller, row.generatedById),
    failedCount: row.failedDisbursements,
    reversedCount: row.reversedDisbursements,
  };
}

/** The payslips `disbursementExceptionOf` flags; the Prisma twin of that function. Change both together. */
const EXCEPTION_WHERE: Prisma.PayslipWhereInput = {
  NOT: { disbursementState: 'PAID' },
  OR: [
    { reversedDisbursements: { gt: 0 } },
    { failedDisbursements: { gt: 0 } },
    { disbursementState: 'PART_PAID' },
  ],
};

interface LockedPayslip {
  code: number;
  grossPaise: number;
  earningsPaise: number;
  unpaidLeavePaise: number;
  deductionsPaise: number;
  disbursedPaise: number;
  month: Date;
  approvedAt: Date | null;
}

/**
 * Locks one payslip row (`FOR UPDATE`; Prisma can't express it) and reads its money. Every write of a payslip's
 * disbursements and of `disbursedPaise` goes through it, so two payments racing cannot both fit the same balance.
 * A voided payslip is refused: the void and this lock exclude each other.
 */
async function lockPayslip(
  tx: Prisma.TransactionClient,
  id: string,
  { inForce }: { inForce: boolean },
): Promise<LockedPayslip> {
  const rows = await tx.$queryRaw<LockedPayslip[]>`
    SELECT "code", "grossPaise", "earningsPaise", "unpaidLeavePaise", "deductionsPaise", "disbursedPaise", "month", "approvedAt"
    FROM "payslips" WHERE "id" = ${id} AND (NOT ${inForce} OR "archivedAt" IS NULL) FOR UPDATE`;
  const row = rows[0];
  if (!row) throw new NotFoundException(PAYSLIP_NOT_FOUND);
  return row;
}

/**
 * Salary disbursement reconciliation (T-902, F-169, D-339 to D-341). A payslip in force is the approved amount; the bank
 * payments recorded against it are summed onto the payslip (`disbursedPaise`, state, failure and reversal counts) by
 * `settle`, the only writer of those columns.
 */
@Injectable()
export class PayrollDisbursementsService {
  constructor(private readonly prisma: PrismaService) {}

  async reconciliation(
    caller: Caller,
    query: ListReconciliationQuery,
  ): Promise<ReconciliationPage> {
    const filters: Prisma.PayslipWhereInput[] = [
      payslipScope(caller),
      { archivedAt: null },
      { month: monthBounds(query.month).first },
    ];
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({ user: { OR: [{ name: contains }, { email: contains }] } });
    }
    if (query.state) filters.push({ disbursementState: query.state });
    if (query.exceptionsOnly) filters.push(EXCEPTION_WHERE);
    const where: Prisma.PayslipWhereInput = { AND: filters };

    const [rows, total, sum, byState, exceptionCount, unapprovedCount] =
      await this.prisma.$transaction(
        [
          this.prisma.payslip.findMany({
            where,
            select: RECONCILIATION_SELECT,
            orderBy: [{ code: 'desc' }],
            ...pageArgs(query),
          }),
          this.prisma.payslip.count({ where }),
          this.prisma.payslip.aggregate({
            where,
            _sum: {
              grossPaise: true,
              earningsPaise: true,
              unpaidLeavePaise: true,
              deductionsPaise: true,
              disbursedPaise: true,
            },
          }),
          this.prisma.payslip.groupBy({
            by: ['disbursementState'],
            where,
            _count: { _all: true },
            orderBy: { disbursementState: 'asc' },
          }),
          this.prisma.payslip.count({
            where: { AND: [where, EXCEPTION_WHERE] },
          }),
          this.prisma.payslip.count({
            where: { AND: [where, { approvedAt: null }] },
          }),
        ],
        READ_TRANSACTION,
      );
    const duePaise = netPayPaise({
      grossPaise: sum._sum.grossPaise ?? 0,
      earningsPaise: sum._sum.earningsPaise ?? 0,
      unpaidLeavePaise: sum._sum.unpaidLeavePaise ?? 0,
      deductionsPaise: sum._sum.deductionsPaise ?? 0,
    });
    const disbursedPaise = sum._sum.disbursedPaise ?? 0;
    const countOf = (state: DisbursementState) =>
      byState.find((g) => g.disbursementState === state)?._count._all ?? 0;
    return {
      items: rows.map((row) => toRow(row, caller)),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totals: {
        duePaise,
        disbursedPaise,
        balancePaise: duePaise - disbursedPaise,
        exceptionCount,
        unapprovedCount,
        pendingCount: countOf('PENDING'),
        partPaidCount: countOf('PART_PAID'),
        paidCount: countOf('PAID'),
      },
    };
  }

  /** The payments recorded against one payslip, newest first. The payslip must be in scope (404 otherwise). */
  async list(
    caller: Caller,
    query: ListDisbursementsQuery,
  ): Promise<DisbursementPage> {
    const payslip = await this.prisma.payslip.findFirst({
      where: { AND: [{ id: query.payslipId }, payslipScope(caller)] },
      select: { id: true },
    });
    if (!payslip) throw new NotFoundException(PAYSLIP_NOT_FOUND);
    const where = { payslipId: payslip.id };
    const [rows, total] = await this.prisma.$transaction(
      [
        this.prisma.payslipDisbursement.findMany({
          where,
          select: DISBURSEMENT_SELECT,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          ...pageArgs(query),
        }),
        this.prisma.payslipDisbursement.count({ where }),
      ],
      READ_TRANSACTION,
    );
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** One payment, or one the bank refused, against one payslip. */
  async record(
    caller: Caller,
    dto: RecordDisbursementDto,
  ): Promise<DisbursementResponse> {
    this.assertDay(dto.paidOn);
    if (dto.outcome === 'FAILED' && !dto.reason) {
      throw new BadRequestException("Enter the bank's reason for the failure.");
    }
    if (dto.outcome === 'PAID' && dto.reason) {
      throw new BadRequestException('A reason is only for a failed payment.');
    }
    await this.assertPayslip(caller, [dto.payslipId]);
    return this.prisma.$transaction(async (tx) => {
      const payslip = await lockPayslip(tx, dto.payslipId, { inForce: true });
      this.assertPayable(payslip, dto.paidOn);
      const net = netPayPaise(payslip);
      if (dto.amountPaise > net) {
        throw new BadRequestException(
          "The amount is more than this payslip's net pay.",
        );
      }
      if (
        dto.outcome === 'PAID' &&
        dto.amountPaise > net - payslip.disbursedPaise
      ) {
        throw new ConflictException(
          'This is more than is still owed on this payslip.',
        );
      }
      return this.write(tx, caller, {
        payslipId: dto.payslipId,
        net,
        status: dto.outcome,
        amountPaise: dto.amountPaise,
        reference: dto.reference,
        paidOn: dto.paidOn,
        reason: dto.reason ?? null,
      });
    });
  }

  /** One bank file paid several payslips: each is paid what is still owed on it, in full, under one reference. */
  async batch(
    caller: Caller,
    dto: BatchDisbursementDto,
  ): Promise<BatchDisbursementResponse> {
    this.assertDay(dto.paidOn);
    await this.assertPayslip(caller, dto.payslipIds);
    // Locked in id order, so two overlapping batches cannot wait on each other.
    const ids = [...dto.payslipIds].sort();
    const items = await this.prisma.$transaction(async (tx) => {
      const written: DisbursementResponse[] = [];
      for (const payslipId of ids) {
        const payslip = await lockPayslip(tx, payslipId, { inForce: true });
        this.assertPayable(payslip, dto.paidOn);
        const net = netPayPaise(payslip);
        // A payslip with no net pay owes nothing: the batch passes it by (D-340).
        if (net <= 0) continue;
        const owed = net - payslip.disbursedPaise;
        if (owed <= 0) {
          throw new ConflictException(
            `PAY-${String(payslip.code).padStart(4, '0')} is already paid in full.`,
          );
        }
        written.push(
          await this.write(tx, caller, {
            payslipId,
            net,
            status: 'PAID',
            amountPaise: owed,
            reference: dto.reference,
            paidOn: dto.paidOn,
            reason: null,
          }),
        );
      }
      return written;
    });
    return { items };
  }

  /** The bank took a payment back: the row stays, marked reversed, and leaves the paid sum. */
  async reverse(
    caller: Caller,
    id: string,
    dto: ReverseDisbursementDto,
  ): Promise<DisbursementResponse> {
    const found = await this.prisma.payslipDisbursement.findFirst({
      where: { AND: [{ id }, { payslip: payslipScope(caller) }] },
      select: { payslipId: true },
    });
    if (!found) throw new NotFoundException(DISBURSEMENT_NOT_FOUND);
    return this.prisma.$transaction(async (tx) => {
      const payslip = await lockPayslip(tx, found.payslipId, {
        inForce: false,
      });
      // Guarded on PAID, so a second reversal racing this one gets 409.
      const { count } = await tx.payslipDisbursement.updateMany({
        where: { id, status: 'PAID' },
        data: {
          status: 'REVERSED',
          reverseReason: dto.reason,
          reversedAt: new Date(),
          reversedById: caller.id,
        },
      });
      if (count === 0) {
        throw new ConflictException('Only a paid payment can be reversed.');
      }
      await tx.payslipDisbursementEvent.create({
        data: {
          disbursementId: id,
          toStatus: 'REVERSED',
          note: dto.reason,
          byId: caller.id,
        },
        select: { id: true },
      });
      await this.settle(tx, found.payslipId, netPayPaise(payslip));
      const row = await tx.payslipDisbursement.findUniqueOrThrow({
        where: { id },
        select: DISBURSEMENT_SELECT,
      });
      return toResponse(row);
    });
  }

  /** 400 for a day in the future: the bank cannot have paid yet. */
  private assertDay(day: string): void {
    if (day > indiaDay(new Date())) {
      throw new BadRequestException("The date can't be in the future.");
    }
  }

  /** The payslip must be approved, and the bank cannot have paid it before its month began (409, 400). */
  private assertPayable(
    payslip: Pick<LockedPayslip, 'code' | 'month' | 'approvedAt'>,
    paidOn: string,
  ): void {
    if (!payslip.approvedAt) {
      throw new ConflictException(
        `PAY-${String(payslip.code).padStart(4, '0')} has not been approved for payment yet.`,
      );
    }
    if (paidOn < fromDbDate(payslip.month)) {
      throw new BadRequestException(
        "The date can't be before the month this payslip is for.",
      );
    }
  }

  /**
   * Approves the month's payslips in force that are not approved yet (D-339). Whoever ran a payslip cannot approve it
   * unless they are the Owner, so a payslip the caller generated is counted in `needOtherApprover` and left alone.
   * The write is guarded on `approvedAt IS NULL`, so two approvers racing approve each payslip once.
   */
  async approve(
    caller: Caller,
    dto: ApprovePayslipsDto,
  ): Promise<ApprovePayslipsResponse> {
    const open = await this.prisma.payslip.findMany({
      where: {
        AND: [
          payslipScope(caller),
          { archivedAt: null, approvedAt: null },
          { month: monthBounds(dto.month).first },
        ],
      },
      select: { id: true, generatedById: true },
      take: MAX_APPROVE_BATCH,
    });
    const mine = open.filter((p) => canApprovePayslip(caller, p.generatedById));
    const approved = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.payslip.updateManyAndReturn({
        where: {
          id: { in: mine.map((p) => p.id) },
          archivedAt: null,
          approvedAt: null,
        },
        data: { approvedAt: new Date(), approvedById: caller.id },
        select: { id: true },
      });
      await tx.payslipApprovalEvent.createMany({
        data: rows.map((row) => ({ payslipId: row.id, byId: caller.id })),
      });
      return rows.length;
    });
    return { approved, needOtherApprover: open.length - mine.length };
  }

  /** 404 unless every payslip is in the caller's scope and in force; the scope itself is `payslipScope`. */
  private async assertPayslip(
    caller: Caller,
    ids: readonly string[],
  ): Promise<void> {
    const count = await this.prisma.payslip.count({
      where: {
        AND: [
          { id: { in: [...ids] } },
          payslipScope(caller),
          { archivedAt: null },
        ],
      },
    });
    if (count !== ids.length) throw new NotFoundException(PAYSLIP_NOT_FOUND);
  }

  /** Writes the row and its audit event, then settles the payslip. The payslip is locked by the caller. */
  private async write(
    tx: Prisma.TransactionClient,
    caller: Caller,
    input: {
      payslipId: string;
      net: number;
      status: 'PAID' | 'FAILED';
      amountPaise: number;
      reference: string;
      paidOn: string;
      reason: string | null;
    },
  ): Promise<DisbursementResponse> {
    const same = await tx.payslipDisbursement.count({
      where: {
        payslipId: input.payslipId,
        reference: input.reference,
        status: input.status,
      },
    });
    if (same > 0) {
      throw new ConflictException(
        'This bank reference is already recorded for this payslip.',
      );
    }
    const row = await tx.payslipDisbursement.create({
      data: {
        payslipId: input.payslipId,
        status: input.status,
        amountPaise: input.amountPaise,
        reference: input.reference,
        paidOn: toDbDate(input.paidOn),
        failureReason: input.status === 'FAILED' ? input.reason : null,
        recordedById: caller.id,
        events: {
          create: {
            toStatus: input.status,
            note: input.reason,
            byId: caller.id,
          },
        },
      },
      select: DISBURSEMENT_SELECT,
    });
    await this.settle(tx, input.payslipId, input.net);
    return toResponse(row);
  }

  /**
   * Re-adds the payslip's payments from its rows and writes the totals back: paid sum, state, failure and reversal
   * counts. The one writer of those columns; the payslip is locked by the caller.
   */
  private async settle(
    tx: Prisma.TransactionClient,
    payslipId: string,
    net: number,
  ): Promise<void> {
    const groups = await tx.payslipDisbursement.groupBy({
      by: ['status'],
      where: { payslipId },
      _sum: { amountPaise: true },
      _count: { _all: true },
      orderBy: { status: 'asc' },
    });
    const of = (status: 'PAID' | 'FAILED' | 'REVERSED') =>
      groups.find((g) => g.status === status);
    const disbursedPaise = of('PAID')?._sum.amountPaise ?? 0;
    await tx.payslip.update({
      where: { id: payslipId },
      data: {
        disbursedPaise,
        disbursementState: disbursementStateOf(net, disbursedPaise),
        failedDisbursements: of('FAILED')?._count._all ?? 0,
        reversedDisbursements: of('REVERSED')?._count._all ?? 0,
      },
      select: { id: true },
    });
  }
}
