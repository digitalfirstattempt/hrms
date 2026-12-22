import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { employeeDeploymentScope } from '../common/data-scope.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { settlementPaymentState } from '../common/settlement-payment-state.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { monthBounds } from '../payroll/payroll.service.js';
import type {
  ListSettlementPaymentsQuery,
  PaySettlementDto,
} from './dto/settlement-payment.dto.js';
import type {
  SettlementPaymentPage,
  SettlementPaymentResponse,
  SettlementPaymentRow,
} from './dto/settlement-payment.response.js';
import type { ReverseDisbursementDto } from './dto/reverse-disbursement.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const NOT_FOUND = 'This settlement was not found.';
const PAYMENT_NOT_FOUND = 'This payment was not found.';

const PAYMENT_SELECT = {
  id: true,
  settlementId: true,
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
} satisfies Prisma.SettlementDisbursementSelect;

type PaymentRow = Prisma.SettlementDisbursementGetPayload<{
  select: typeof PAYMENT_SELECT;
}>;

function toPayment(row: PaymentRow): SettlementPaymentResponse {
  const { paidOn, reversedAt, createdAt, ...fields } = row;
  return {
    ...fields,
    paidOn: fromDbDate(paidOn),
    reversedAt: reversedAt?.toISOString() ?? null,
    createdAt: createdAt.toISOString(),
  };
}

const ROW_SELECT = {
  id: true,
  deploymentId: true,
  month: true,
  lastWorkingDay: true,
  netPaise: true,
  approvedAt: true,
  user: { select: { id: true, name: true } },
  disbursements: {
    select: PAYMENT_SELECT,
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    take: 20,
  },
} satisfies Prisma.DeploymentSettlementSelect;

type StatusCounts = Record<'PAID' | 'FAILED' | 'REVERSED', number>;

interface LockedSettlement {
  status: string;
  netPaise: number;
  month: Date;
}

/**
 * Pays an approved final settlement through the disbursement ledger (T-1092, F-171, D-1105). The amount is the
 * settlement's net, read under a row lock; the one PAID row it may hold is a partial unique index, so it is paid once.
 * A failed payment can be tried again and a reversed one paid again.
 */
@Injectable()
export class SettlementPaymentsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The month's approved settlements with their payments, and the totals over every match. */
  async list(
    caller: Caller,
    query: ListSettlementPaymentsQuery,
  ): Promise<SettlementPaymentPage> {
    const filters: Prisma.DeploymentSettlementWhereInput[] = [
      { deployment: employeeDeploymentScope(caller) },
      { status: 'APPROVED' },
      { month: monthBounds(query.month).first },
    ];
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({ user: { OR: [{ name: contains }, { email: contains }] } });
    }
    const base: Prisma.DeploymentSettlementWhereInput = { AND: filters };
    const paid = { disbursements: { some: { status: 'PAID' } } } as const;
    const unpaid = { netPaise: { gt: 0 }, NOT: paid };
    const inState = {
      PAID: paid,
      UNPAID: unpaid,
      NOTHING_DUE: { netPaise: { lte: 0 }, NOT: paid },
    };
    const where: Prisma.DeploymentSettlementWhereInput = query.state
      ? { AND: [base, inState[query.state]] }
      : base;
    const [rows, total, approved, paidSum, unpaidCount] =
      await this.prisma.$transaction(
        [
          this.prisma.deploymentSettlement.findMany({
            where,
            select: ROW_SELECT,
            orderBy: [{ lastWorkingDay: 'desc' }, { id: 'asc' }],
            ...pageArgs(query),
          }),
          this.prisma.deploymentSettlement.count({ where }),
          this.prisma.deploymentSettlement.aggregate({
            where,
            _sum: { netPaise: true },
          }),
          this.prisma.settlementDisbursement.aggregate({
            where: { status: 'PAID', settlement: where },
            _sum: { amountPaise: true },
          }),
          this.prisma.deploymentSettlement.count({
            where: { AND: [where, unpaid] },
          }),
        ],
        READ_TRANSACTION,
      );
    // State and counts come from every payment, not the 20 newest each row shows.
    const grouped = await this.prisma.settlementDisbursement.groupBy({
      by: ['settlementId', 'status'],
      where: { settlementId: { in: rows.map((r) => r.id) } },
      _count: { _all: true },
    });
    const counts = new Map<string, StatusCounts>();
    for (const g of grouped) {
      const c = counts.get(g.settlementId) ?? {
        PAID: 0,
        FAILED: 0,
        REVERSED: 0,
      };
      c[g.status] = g._count._all;
      counts.set(g.settlementId, c);
    }
    const approvedPaise = approved._sum.netPaise ?? 0;
    const paidPaise = paidSum._sum.amountPaise ?? 0;
    return {
      items: rows.map((r) => toRow(r, counts.get(r.id))),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totals: {
        approvedPaise,
        paidPaise,
        unpaidPaise: approvedPaise - paidPaise,
        unpaidCount,
      },
    };
  }

  /** The bank paid an approved settlement, or refused it. */
  async pay(
    caller: Caller,
    dto: PaySettlementDto,
  ): Promise<SettlementPaymentResponse> {
    if (dto.paidOn > indiaDay(new Date())) {
      throw new BadRequestException("The date can't be in the future.");
    }
    if (dto.outcome === 'FAILED' && !dto.reason) {
      throw new BadRequestException("Enter the bank's reason for the failure.");
    }
    if (dto.outcome === 'PAID' && dto.reason) {
      throw new BadRequestException('A reason is only for a failed payment.');
    }
    await this.assertVisible(caller, dto.settlementId);
    return this.prisma.$transaction(async (tx) => {
      const settlement = await lockSettlement(tx, dto.settlementId);
      if (settlement.status !== 'APPROVED') {
        throw new ConflictException('Only an approved settlement can be paid.');
      }
      if (settlement.netPaise <= 0) {
        throw new ConflictException('This settlement has nothing to pay.');
      }
      if (dto.paidOn < fromDbDate(settlement.month)) {
        throw new BadRequestException(
          "The date can't be before the month this settlement is for.",
        );
      }
      const paid = await tx.settlementDisbursement.count({
        where: { settlementId: dto.settlementId, status: 'PAID' },
      });
      if (paid > 0) {
        throw new ConflictException(
          dto.outcome === 'PAID'
            ? 'This settlement is already paid.'
            : 'This settlement is already paid; reverse the payment before recording a failure.',
        );
      }
      const same = await tx.settlementDisbursement.count({
        where: {
          settlementId: dto.settlementId,
          reference: dto.reference,
          status: dto.outcome,
        },
      });
      if (same > 0) {
        throw new ConflictException(
          'This bank reference is already recorded for this settlement.',
        );
      }
      const row = await tx.settlementDisbursement.create({
        data: {
          settlementId: dto.settlementId,
          status: dto.outcome,
          amountPaise: settlement.netPaise,
          reference: dto.reference,
          paidOn: toDbDate(dto.paidOn),
          failureReason: dto.outcome === 'FAILED' ? dto.reason : null,
          recordedById: caller.id,
          events: {
            create: {
              toStatus: dto.outcome,
              note: dto.reason ?? null,
              byId: caller.id,
            },
          },
        },
        select: PAYMENT_SELECT,
      });
      return toPayment(row);
    });
  }

  /** The bank took a paid settlement back: the row stays, marked reversed, and the settlement can be paid again. */
  async reverse(
    caller: Caller,
    id: string,
    dto: ReverseDisbursementDto,
  ): Promise<SettlementPaymentResponse> {
    const found = await this.prisma.settlementDisbursement.findFirst({
      where: {
        AND: [
          { id },
          { settlement: { deployment: employeeDeploymentScope(caller) } },
        ],
      },
      select: { settlementId: true },
    });
    if (!found) throw new NotFoundException(PAYMENT_NOT_FOUND);
    return this.prisma.$transaction(async (tx) => {
      await lockSettlement(tx, found.settlementId);
      // Guarded on PAID, so a second reversal racing this one gets 409.
      const { count } = await tx.settlementDisbursement.updateMany({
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
      await tx.settlementDisbursementEvent.create({
        data: {
          disbursementId: id,
          toStatus: 'REVERSED',
          note: dto.reason,
          byId: caller.id,
        },
        select: { id: true },
      });
      const row = await tx.settlementDisbursement.findUniqueOrThrow({
        where: { id },
        select: PAYMENT_SELECT,
      });
      return toPayment(row);
    });
  }

  /** 404 unless the settlement's deployment is in the caller's scope. */
  private async assertVisible(caller: Caller, id: string): Promise<void> {
    const found = await this.prisma.deploymentSettlement.findFirst({
      where: { AND: [{ id }, { deployment: employeeDeploymentScope(caller) }] },
      select: { id: true },
    });
    if (!found) throw new NotFoundException(NOT_FOUND);
  }
}

/** Locks one settlement row (`FOR UPDATE`) and reads what a payment needs, so two payments cannot both be the first. */
async function lockSettlement(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<LockedSettlement> {
  const rows = await tx.$queryRaw<LockedSettlement[]>`
    SELECT "status"::text AS "status", "netPaise", "month"
    FROM "deployment_settlements" WHERE "id" = ${id} FOR UPDATE`;
  const row = rows[0];
  if (!row) throw new NotFoundException(NOT_FOUND);
  return row;
}

function toRow(
  row: Prisma.DeploymentSettlementGetPayload<{ select: typeof ROW_SELECT }>,
  counts: StatusCounts = { PAID: 0, FAILED: 0, REVERSED: 0 },
): SettlementPaymentRow {
  const payments = row.disbursements.map(toPayment);
  return {
    settlementId: row.id,
    deploymentId: row.deploymentId,
    employee: row.user,
    month: fromDbDate(row.month).slice(0, 7),
    lastWorkingDay: fromDbDate(row.lastWorkingDay),
    netPaise: row.netPaise,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    state: settlementPaymentState(row.netPaise, counts.PAID > 0),
    failedCount: counts.FAILED,
    reversedCount: counts.REVERSED,
    payments,
  };
}
