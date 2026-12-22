import { inAgency } from '../common/agency.js';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  DISBURSEMENT_ROLES,
  canApprovePayslip,
  disbursementExceptionOf,
  disbursementStateOf,
  netPayPaise,
  type BankFileLayout,
  type DisbursementState,
  STATEMENT_IMPORT_MAX_ROWS,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { payslipScope } from '../common/data-scope.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import { createNotifications } from '../common/create-notifications.js';
import { pageArgs } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { Prisma } from '../generated/prisma/client.js';
import { readImportFile } from '../candidate-import/import-file.js';
import { ImportFileError } from '../candidate-import/import-file-error.js';
import type { UploadedImport } from '../candidate-import/candidate-import.service.js';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import { EmployeeIdentityService } from '../employees/employee-identity.service.js';
import { formatRupees } from '../payments/rupees.js';
import { monthBounds, PAYROLL_RUN_MAX } from '../payroll/payroll.service.js';
import {
  bankFileFor,
  bankFileName,
  parseStatement,
  payslipCodeText,
  type BankFileRow,
  type StatementLine,
} from './bank-file.js';
import { reconciliationCsv } from './reconciliation-csv.js';
import type { BankFilePreviewResponse } from './dto/bank-file.response.js';
import type {
  StatementImportResponse,
  StatementLineResult,
} from './dto/statement-import.response.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ApprovePayslipsDto } from './dto/approve-payslips.dto.js';
import type { RevokePayslipApprovalDto } from './dto/revoke-payslip-approval.dto.js';
import type { BatchDisbursementDto } from './dto/batch-disbursement.dto.js';
import type { ListDisbursementsQuery } from './dto/list-disbursements.query.js';
import { recordSensitiveListRead } from '../common/sensitive-read.js';
import type { ExportReconciliationQuery } from './dto/export-reconciliation.query.js';
import type { ListReconciliationQuery } from './dto/list-reconciliation.query.js';
import type {
  ApprovePayslipsResponse,
  AwaitingApproval,
  RevokePayslipApprovalResponse,
  BatchDisbursementResponse,
  DisbursementPage,
  DisbursementResponse,
  ReconciliationPage,
  ReconciliationRow,
  ReconciliationTotals,
} from './dto/payroll-disbursement.response.js';
import type { RecordDisbursementDto } from './dto/record-disbursement.dto.js';
import type { ReverseDisbursementDto } from './dto/reverse-disbursement.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

function requiredMonth(dto: ApprovePayslipsDto): string {
  if (!dto.month) {
    throw new BadRequestException('Choose a month or some payslips.');
  }
  return dto.month;
}

/** The month's payslips in force that nobody approved yet: what the approve button counts and what approving a month takes. */
const awaitingWhere = (month: string) =>
  ({
    archivedAt: null,
    approvedAt: null,
    month: monthBounds(month).first,
  }) satisfies Prisma.PayslipWhereInput;

/** The columns `netPayPaise` adds up. */
const NET_COLUMNS = {
  grossPaise: true,
  earningsPaise: true,
  unpaidLeavePaise: true,
  deductionsPaise: true,
} as const;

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

function toRow(
  row: ReconciliationSource,
  caller: Caller,
  requireSecond: boolean,
): ReconciliationRow {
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
      row.approvedAt === null &&
      canApprovePayslip(caller, row.generatedById, requireSecond),
    canRevoke:
      row.approvedAt !== null &&
      row.disbursedPaise === 0 &&
      row.failedDisbursements === 0 &&
      row.reversedDisbursements === 0,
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
  private readonly logger = new Logger(PayrollDisbursementsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly identity: EmployeeIdentityService,
    private readonly settings: AppSettingsService,
  ) {}

  /** One page of the month's reconciliation with the totals over every match (the screen). */
  async reconciliation(
    caller: Caller,
    query: ListReconciliationQuery,
  ): Promise<ReconciliationPage> {
    const { items, total, totals } = await this.readReconciliation(
      caller,
      query,
      pageArgs(query),
    );
    return {
      items,
      total,
      page: query.page,
      pageSize: query.pageSize,
      totals,
      awaitingApproval: await this.awaitingApproval(caller, query.month),
    };
  }

  /**
   * What "Approve for payment" would approve (D-22508b): every payslip of the month in force and not approved that this caller
   * may approve, whatever the screen's filters show, and how many need another approver. `approve` works on the same rows.
   */
  private async awaitingApproval(
    caller: Caller,
    month: string,
  ): Promise<AwaitingApproval> {
    const [groups, requireSecond] = await Promise.all([
      this.prisma.payslip.groupBy({
        by: ['generatedById'],
        where: { AND: [payslipScope(caller), awaitingWhere(month)] },
        _count: { _all: true },
        _sum: NET_COLUMNS,
        orderBy: { generatedById: 'asc' },
      }),
      this.settings.get('payroll.requireSecondApprover', caller.agencyId),
    ]);
    const result = { count: 0, netPaise: 0, needOtherApprover: 0 };
    for (const group of groups) {
      if (canApprovePayslip(caller, group.generatedById, requireSecond)) {
        result.count += group._count._all;
        result.netPaise += netPayPaise({
          grossPaise: group._sum.grossPaise ?? 0,
          earningsPaise: group._sum.earningsPaise ?? 0,
          unpaidLeavePaise: group._sum.unpaidLeavePaise ?? 0,
          deductionsPaise: group._sum.deductionsPaise ?? 0,
        });
      } else result.needOtherApprover += group._count._all;
    }
    return result;
  }

  /**
   * The month's reconciliation as a CSV (T-1024, D-417): every payslip the filters match, from the same
   * `readReconciliation` as the screen, so rows and totals are the screen's. 400 past `PAYROLL_RUN_MAX`, never a
   * cut-short file. Carries no account number.
   */
  async reconciliationExport(
    caller: Caller,
    query: ExportReconciliationQuery,
  ): Promise<{ fileName: string; csv: string }> {
    const { items, total, totals } = await this.readReconciliation(
      caller,
      query,
      { skip: 0, take: PAYROLL_RUN_MAX + 1 },
    );
    if (total > PAYROLL_RUN_MAX) {
      throw new BadRequestException(
        `This month has more than ${PAYROLL_RUN_MAX} payslips and a file holds at most that many. Narrow the filters.`,
      );
    }
    await recordSensitiveListRead(
      this.prisma,
      caller.id,
      'RECONCILIATION_EXPORT',
      items.length,
      query,
    );
    return {
      fileName: `disbursement-reconciliation-${query.month}.csv`,
      csv: reconciliationCsv(query.month, items, totals),
    };
  }

  /** The one read of the reconciliation: rows for `paging`, and the count and totals over every match. */
  private async readReconciliation(
    caller: Caller,
    query: ExportReconciliationQuery,
    paging: { skip: number; take: number },
  ): Promise<{
    items: ReconciliationRow[];
    total: number;
    totals: ReconciliationTotals;
  }> {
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
    const requireSecond = await this.settings.get(
      'payroll.requireSecondApprover',
      caller.agencyId,
    );

    const [rows, total, sum, byState, exceptionCount, unapprovedCount] =
      await this.prisma.$transaction(
        [
          this.prisma.payslip.findMany({
            where,
            select: RECONCILIATION_SELECT,
            orderBy: [{ code: 'desc' }],
            ...paging,
          }),
          this.prisma.payslip.count({ where }),
          this.prisma.payslip.aggregate({
            where,
            _sum: { ...NET_COLUMNS, disbursedPaise: true },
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
      items: rows.map((row) => toRow(row, caller, requireSecond)),
      total,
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
    const row = await this.prisma.$transaction(async (tx) => {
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
    if (row.status === 'FAILED') await this.notifyPaymentProblem(caller, row);
    return row;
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
    const row = await this.prisma.$transaction((tx) =>
      this.reverseRow(tx, caller, id, found.payslipId, dto.reason),
    );
    await this.notifyPaymentProblem(caller, row);
    return row;
  }

  /**
   * Tells the Owner and Accounts that a payment failed or was taken back (T-1024, D-417). Both ways in a payment
   * problem is recorded, `record` (FAILED) and `reverse`, call it once the transaction has committed (a statement
   * import and a batch only record PAID, so they have none). It names the person and the payslip code, never an
   * amount or an account number, and never the caller. The unique key `(userId, disbursementId, kind)` makes it once
   * per payment, person and kind. **A notice never fails the payment:** any error is logged by name and swallowed.
   */
  private async notifyPaymentProblem(
    caller: Caller,
    payment: DisbursementResponse,
  ): Promise<void> {
    if (payment.status !== 'FAILED' && payment.status !== 'REVERSED') return;
    try {
      const payslip = await this.prisma.payslip.findUniqueOrThrow({
        where: { id: payment.payslipId },
        select: {
          code: true,
          month: true,
          archivedAt: true,
          user: { select: { name: true } },
        },
      });
      const people = await this.prisma.user.findMany({
        where: {
          ...inAgency(caller),
          role: { in: [...DISBURSEMENT_ROLES] },
          archivedAt: null,
          id: { not: caller.id },
        },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      const failed = payment.status === 'FAILED';
      const month = payslip.month.toISOString().slice(0, 7);
      // A voided payslip is not paid again, so the notice does not ask for it.
      const ask = payslip.archivedAt ? '' : ' It needs to be paid again.';
      const message = `The salary payment for ${payslip.user.name} (${payslipCodeText(payslip.code)}, ${month}) ${failed ? 'failed' : 'was reversed'}.${ask}`;
      await createNotifications(
        this.prisma,
        people.map((person) => ({
          userId: person.id,
          kind: failed ? 'DISBURSEMENT_FAILED' : 'DISBURSEMENT_REVERSED',
          message,
          month,
          disbursementId: payment.id,
        })),
        { skipDuplicates: true },
      );
    } catch (error) {
      this.logger.error(
        `Could not raise the notice for payment ${payment.id} (${error instanceof Error ? error.name : 'unknown error'}).`,
      );
    }
  }

  /**
   * The month's payable payslips (T-1023, D-393): in force, approved for payment and not fully paid, each with the
   * balance still owed. A payslip with no net pay is PAID from the start, so it never appears. 400 past
   * `PAYROLL_RUN_MAX`, like the other exports.
   */
  private async payables(caller: Caller, month: string) {
    const rows = await this.prisma.payslip.findMany({
      where: {
        AND: [
          payslipScope(caller),
          { archivedAt: null, approvedAt: { not: null } },
          { NOT: { disbursementState: 'PAID' } },
          { month: monthBounds(month).first },
        ],
      },
      select: {
        code: true,
        month: true,
        grossPaise: true,
        earningsPaise: true,
        unpaidLeavePaise: true,
        deductionsPaise: true,
        disbursedPaise: true,
        user: { select: { id: true, name: true } },
      },
      orderBy: [{ user: { name: 'asc' } }, { code: 'asc' }],
      take: PAYROLL_RUN_MAX + 1,
    });
    if (rows.length > PAYROLL_RUN_MAX) {
      throw new BadRequestException(
        `This month has more than ${PAYROLL_RUN_MAX} payslips to pay and a bank file holds at most that many.`,
      );
    }
    return rows
      .map((row) => ({
        ...row,
        balancePaise: netPayPaise(row) - row.disbursedPaise,
      }))
      .filter((row) => row.balancePaise > 0);
  }

  /** What the bank file would hold, and who is left out for missing bank details. Decrypts nothing, logs nothing. */
  async bankFilePreview(
    caller: Caller,
    month: string,
  ): Promise<BankFilePreviewResponse> {
    const rows = await this.payables(caller, month);
    const ready = new Set(
      (
        await this.prisma.employeeIdentity.findMany({
          where: {
            userId: { in: rows.map((r) => r.user.id) },
            bankAccountCipher: { not: null },
            ifsc: { not: null },
          },
          select: { userId: true },
        })
      ).map((r) => r.userId),
    );
    const included = rows.filter((r) => ready.has(r.user.id));
    const notApprovedCount = await this.prisma.payslip.count({
      where: {
        AND: [
          payslipScope(caller),
          { archivedAt: null, approvedAt: null },
          { NOT: { disbursementState: 'PAID' } },
          { month: monthBounds(month).first },
        ],
      },
    });
    return {
      month,
      count: included.length,
      totalPaise: included.reduce((sum, r) => sum + r.balancePaise, 0),
      missingBankDetails: rows
        .filter((r) => !ready.has(r.user.id))
        .map((r) => ({ code: r.code, employee: r.user.name })),
      notApprovedCount,
    };
  }

  /**
   * The bank bulk-transfer CSV (T-1023, D-393). Each account number revealed writes its identity `REVEALED` event
   * (`EmployeeIdentityService.revealPayees`). 409 when no payslip has bank details and a balance.
   */
  async bankFile(
    caller: Caller,
    month: string,
    layout: BankFileLayout = 'GENERIC',
  ): Promise<{ fileName: string; csv: string }> {
    const rows = await this.payables(caller, month);
    const payees = await this.identity.revealPayees(caller, [
      ...new Set(rows.map((r) => r.user.id)),
    ]);
    const file: BankFileRow[] = [];
    for (const row of rows) {
      const payee = payees.get(row.user.id);
      if (!payee) continue;
      file.push({
        code: row.code,
        month: row.month.toISOString().slice(0, 7),
        beneficiary: payee.accountHolderName ?? row.user.name,
        bankName: payee.bankName,
        ifsc: payee.ifsc,
        accountNumber: payee.accountNumber,
        amountPaise: row.balancePaise,
      });
    }
    if (file.length === 0) {
      throw new ConflictException(
        'No approved payslip of this month has a balance and bank details to put in a file.',
      );
    }
    // One row for the file (T-2211, D-22211); each account number keeps its own identity reveal event (D-393).
    await recordSensitiveListRead(
      this.prisma,
      caller.id,
      'BANK_FILE',
      file.length,
      { month, layout },
    );
    return {
      fileName: bankFileName(month, layout),
      csv: bankFileFor(layout, file),
    };
  }

  /** Dry run of a statement: every line judged, nothing written (T-1023, D-394). */
  statementPreview(
    caller: Caller,
    file: UploadedImport | undefined,
  ): Promise<StatementImportResponse> {
    return this.statement(caller, file, true);
  }

  /** Records the matched lines, each under its own payslip lock; the rest are listed and nothing about them is written. */
  statementImport(
    caller: Caller,
    file: UploadedImport | undefined,
  ): Promise<StatementImportResponse> {
    return this.statement(caller, file, false);
  }

  private async statement(
    caller: Caller,
    file: UploadedImport | undefined,
    dryRun: boolean,
  ): Promise<StatementImportResponse> {
    if (!file) throw new BadRequestException('Choose a CSV or Excel file.');
    let lines: StatementLine[];
    try {
      lines = parseStatement(
        readImportFile(
          file.buffer,
          'statement lines',
          STATEMENT_IMPORT_MAX_ROWS,
        ),
      );
    } catch (error) {
      if (error instanceof ImportFileError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
    const seen = new Set<string>();
    // Paise already matched per payslip earlier in a dry run, so two lines cannot both claim one balance. A real
    // import needs none: each recorded line is already in the payslip's paid sum under the lock.
    const claimed = new Map<number, number>();
    // PAID lines matched earlier in this dry run, by payslip code and reference, so a RETURNED line later in the
    // same file finds its payment as the real import (sequential commits) would.
    const paidInFile = new Map<string, number>();
    const results: StatementLineResult[] = [];
    for (const line of lines) {
      const base = {
        line: line.line,
        reference: line.reference,
        paidOn: line.paidOn,
        amountPaise: line.amountPaise,
        payslipCode: line.code,
        employee: null,
        kind: line.kind,
        reason: line.reason,
      };
      const failed = (message: string): StatementLineResult => ({
        ...base,
        outcome: 'ERROR',
        message,
      });
      if (line.problem) {
        results.push(failed(line.problem));
        continue;
      }
      const key = `${line.code}:${line.kind}:${line.kind === 'RETURNED' ? line.originalReference : line.reference}`;
      if (seen.has(key)) {
        results.push(
          failed(
            'This reference is repeated for the same payslip in this file.',
          ),
        );
        continue;
      }
      seen.add(key);
      try {
        const judged = dryRun
          ? await this.judge(
              this.prisma,
              caller,
              line,
              false,
              claimed.get(line.code as number) ?? 0,
              paidInFile,
            )
          : await this.prisma.$transaction((tx) =>
              this.judge(tx, caller, line, true, 0, paidInFile),
            );
        const result = judged.result;
        // Told after the commit, like a hand-recorded failure or reversal (D-417).
        if (judged.written) {
          await this.notifyPaymentProblem(caller, judged.written);
        }
        if (dryRun && result.outcome === 'MATCHED' && line.kind === 'PAID') {
          claimed.set(
            line.code as number,
            (claimed.get(line.code as number) ?? 0) + (line.amountPaise ?? 0),
          );
          paidInFile.set(
            `${line.code}:${line.reference}`,
            line.amountPaise as number,
          );
        }
        results.push(result);
      } catch (error) {
        if (error instanceof HttpException) {
          results.push(failed(error.message));
          continue;
        }
        // A database or runtime error on one line must not lose the report; the line is safe to retry.
        this.logger.error(
          `Statement line ${line.line} could not be handled (${error instanceof Error ? error.name : 'unknown error'}).`,
        );
        results.push(
          failed(
            'Could not record this line. Upload the same file again; lines already recorded are skipped.',
          ),
        );
      }
    }
    const matched = results.filter(
      (r) => r.outcome === 'MATCHED' || r.outcome === 'RECORDED',
    );
    return {
      dryRun,
      matchedCount: matched.length,
      matchedPaise: matched
        .filter((r) => r.kind === 'PAID')
        .reduce((sum, r) => sum + (r.amountPaise ?? 0), 0),
      failedCount: matched.filter((r) => r.kind === 'FAILED').length,
      returnedCount: matched.filter((r) => r.kind === 'RETURNED').length,
      alreadyRecordedCount: results.filter(
        (r) => r.outcome === 'ALREADY_RECORDED',
      ).length,
      errorCount: results.filter((r) => r.outcome === 'ERROR').length,
      lines: results,
    };
  }

  /**
   * One statement line against its payslip. With `record` it runs inside the caller's transaction, locks the payslip
   * and writes through `write`; without it it only reads. Any row (paid, failed or reversed) with the same reference
   * on the payslip makes the line already recorded, so a re-upload never pays twice, even after a reversal. A rule
   * that fails throws an HTTP exception whose sentence the caller reports.
   */
  private async judge(
    db: Prisma.TransactionClient,
    caller: Caller,
    line: StatementLine,
    record: boolean,
    claimedPaise: number,
    paidInFile: ReadonlyMap<string, number>,
  ): Promise<{
    result: StatementLineResult;
    written: DisbursementResponse | null;
  }> {
    const paidOn = line.paidOn as string;
    const amountPaise = line.amountPaise as number;
    const code = line.code as number;
    const base = {
      line: line.line,
      reference: line.reference,
      paidOn,
      amountPaise,
      payslipCode: code,
      kind: line.kind,
      reason: line.reason,
    };
    const found = await db.payslip.findFirst({
      where: { AND: [{ code }, payslipScope(caller), { archivedAt: null }] },
      select: { id: true, user: { select: { name: true } } },
    });
    if (!found) {
      throw new NotFoundException(
        `There is no payslip ${payslipCodeText(code)} in force.`,
      );
    }
    const employee = found.user.name;
    const payslip = record
      ? await lockPayslip(db, found.id, { inForce: true })
      : await db.payslip.findUniqueOrThrow({
          where: { id: found.id },
          select: {
            code: true,
            grossPaise: true,
            earningsPaise: true,
            unpaidLeavePaise: true,
            deductionsPaise: true,
            disbursedPaise: true,
            month: true,
            approvedAt: true,
          },
        });
    if (line.kind === 'RETURNED') {
      return this.judgeReturn(
        db,
        caller,
        line,
        base,
        found.id,
        employee,
        record,
        paidInFile,
      );
    }
    const earlier = await db.payslipDisbursement.findFirst({
      where: { payslipId: found.id, reference: line.reference },
      select: { status: true },
    });
    if (earlier) {
      const result: StatementLineResult = {
        ...base,
        employee,
        outcome: 'ALREADY_RECORDED',
        message:
          earlier.status === 'REVERSED'
            ? 'This reference was recorded and then reversed. Record it by hand if the bank paid it again.'
            : earlier.status === 'FAILED'
              ? 'This reference was recorded as a failed payment. Record the payment by hand if the bank paid it.'
              : 'This reference is already recorded for this payslip.',
      };
      return { result, written: null };
    }
    this.assertDay(paidOn);
    this.assertPayable(payslip, paidOn);
    const net = netPayPaise(payslip);
    if (line.kind === 'FAILED') {
      // A refused payment moves no money: it only has to be a plausible one (the manual rule), not the exact balance.
      if (amountPaise > net) {
        throw new BadRequestException(
          "The amount is more than this payslip's net pay.",
        );
      }
      const written = record
        ? await this.write(db, caller, {
            payslipId: found.id,
            net,
            status: 'FAILED',
            amountPaise,
            reference: line.reference,
            paidOn,
            reason: line.reason,
          })
        : null;
      return {
        result: {
          ...base,
          employee,
          outcome: record ? 'RECORDED' : 'MATCHED',
          message: null,
        },
        written,
      };
    }
    const owed = net - payslip.disbursedPaise - claimedPaise;
    if (net <= 0 || owed <= 0) {
      throw new ConflictException(
        `${payslipCodeText(code)} is already paid in full.`,
      );
    }
    if (amountPaise !== owed) {
      throw new ConflictException(
        `The amount is ${formatRupees(amountPaise)} but ${formatRupees(owed)} is owed on ${payslipCodeText(code)}.`,
      );
    }
    if (record) {
      await this.write(db, caller, {
        payslipId: found.id,
        net,
        status: 'PAID',
        amountPaise,
        reference: line.reference,
        paidOn,
        reason: null,
      });
    }
    return {
      result: {
        ...base,
        employee,
        outcome: record ? 'RECORDED' : 'MATCHED',
        message: null,
      },
      written: null,
    };
  }

  /**
   * A returned line (T-1220, D-1113): the bank took a paid payment back. The payment is found by the original
   * reference on the same payslip and reversed with the bank's reason, exactly as `reverse` does. Anything that is
   * not one paid payment of the same amount is listed, not guessed at.
   */
  private async judgeReturn(
    db: Prisma.TransactionClient,
    caller: Caller,
    line: StatementLine,
    base: Omit<StatementLineResult, 'employee' | 'outcome' | 'message'>,
    payslipId: string,
    employee: string,
    record: boolean,
    paidInFile: ReadonlyMap<string, number>,
  ): Promise<{
    result: StatementLineResult;
    written: DisbursementResponse | null;
  }> {
    this.assertDay(line.paidOn as string);
    const target = await db.payslipDisbursement.findFirst({
      where: {
        payslipId,
        reference: line.originalReference,
        status: { in: ['PAID', 'REVERSED'] },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, status: true, amountPaise: true },
    });
    const code = payslipCodeText(line.code as number);
    if (!target && !record) {
      // Dry run: the payment may be an earlier line of this same file, which a real import would have recorded first.
      const inFile = paidInFile.get(`${line.code}:${line.originalReference}`);
      if (inFile !== undefined) {
        if (inFile !== line.amountPaise) {
          throw new ConflictException(
            `The return is ${formatRupees(line.amountPaise as number)} but the payment was ${formatRupees(inFile)}. Reverse it by hand if only part came back.`,
          );
        }
        return {
          result: { ...base, employee, outcome: 'MATCHED', message: null },
          written: null,
        };
      }
    }
    if (!target) {
      throw new NotFoundException(
        `There is no paid payment with reference ${line.originalReference} on ${code} to take back.`,
      );
    }
    if (target.status === 'REVERSED') {
      return {
        result: {
          ...base,
          employee,
          outcome: 'ALREADY_RECORDED',
          message: 'This payment was already reversed.',
        },
        written: null,
      };
    }
    if (target.amountPaise !== line.amountPaise) {
      throw new ConflictException(
        `The return is ${formatRupees(line.amountPaise as number)} but the payment was ${formatRupees(target.amountPaise)}. Reverse it by hand if only part came back.`,
      );
    }
    const written = record
      ? await this.reverseRow(
          db,
          caller,
          target.id,
          payslipId,
          line.reason as string,
        )
      : null;
    return {
      result: {
        ...base,
        employee,
        outcome: record ? 'RECORDED' : 'MATCHED',
        message: null,
      },
      written,
    };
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
   * Approves payslips in force that are not approved yet (D-339): the month's, or only `payslipIds` (T-1022, D-1121).
   * Whoever ran a payslip cannot approve it unless they are the Owner (and the agency does not require a second
   * approver), so a payslip the caller generated is counted in `needOtherApprover` and left alone.
   * With `expected`, 409 and nothing approved when the caller's set is no longer the one they confirmed (D-22508b).
   * The write is guarded on `approvedAt IS NULL`, so two approvers racing approve each payslip once.
   */
  async approve(
    caller: Caller,
    dto: ApprovePayslipsDto,
  ): Promise<ApprovePayslipsResponse> {
    const requireSecond = await this.settings.get(
      'payroll.requireSecondApprover',
      caller.agencyId,
    );
    const ids = dto.payslipIds?.length
      ? [...new Set(dto.payslipIds)]
      : undefined;
    const found = await this.prisma.payslip.findMany({
      where: {
        AND: [
          payslipScope(caller),
          ids
            ? { archivedAt: null, id: { in: ids } }
            : awaitingWhere(requiredMonth(dto)),
        ],
      },
      select: {
        id: true,
        generatedById: true,
        approvedAt: true,
        ...NET_COLUMNS,
      },
      take: MAX_APPROVE_BATCH + 1,
    });
    if (ids && found.length !== ids.length) {
      throw new NotFoundException(PAYSLIP_NOT_FOUND);
    }
    if (found.length > MAX_APPROVE_BATCH) {
      this.logger.warn(
        `Approve refused: more than ${MAX_APPROVE_BATCH} payslips for agency ${caller.agencyId}.`,
      );
      throw new UnprocessableEntityException(
        `A batch approves at most ${MAX_APPROVE_BATCH} payslips. Approve a smaller group.`,
      );
    }
    const open = found.filter((p) => !p.approvedAt);
    const mine = open.filter((p) =>
      canApprovePayslip(caller, p.generatedById, requireSecond),
    );
    if (
      dto.expected &&
      (dto.expected.count !== mine.length ||
        dto.expected.netPaise !==
          mine.reduce((sum, p) => sum + netPayPaise(p), 0))
    ) {
      throw new ConflictException(
        'The payslips waiting for approval changed since you opened this page. Check them and approve again.',
      );
    }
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

  /**
   * Takes back the approval of the named payslips with a reason (T-1022, D-1121). Refused (409, nothing changed)
   * for a payslip that is not approved or has any bank payment recorded (paid, refused or reversed), checked under
   * the payslip lock the payment writers use, so a payment racing a revoke cannot slip between them.
   */
  async revoke(
    caller: Caller,
    dto: RevokePayslipApprovalDto,
  ): Promise<RevokePayslipApprovalResponse> {
    const ids = [...new Set(dto.payslipIds)].sort();
    const visible = await this.prisma.payslip.findMany({
      where: {
        AND: [payslipScope(caller), { archivedAt: null }, { id: { in: ids } }],
      },
      select: { id: true },
    });
    if (visible.length !== ids.length) {
      throw new NotFoundException('Payslip not found.');
    }
    const revoked = await this.prisma.$transaction(async (tx) => {
      for (const id of ids) {
        const payslip = await lockPayslip(tx, id, { inForce: true });
        const code = `PAY-${String(payslip.code).padStart(4, '0')}`;
        if (!payslip.approvedAt) {
          throw new ConflictException(`${code} is not approved for payment.`);
        }
        const payments = await tx.payslipDisbursement.count({
          where: { payslipId: id },
        });
        if (payments > 0) {
          throw new ConflictException(
            `${code} has a bank payment recorded, so its approval can no longer be revoked.`,
          );
        }
      }
      const rows = await tx.payslip.updateManyAndReturn({
        where: { id: { in: ids }, archivedAt: null, approvedAt: { not: null } },
        data: { approvedAt: null, approvedById: null },
        select: { id: true },
      });
      await tx.payslipApprovalEvent.createMany({
        data: rows.map((row) => ({
          payslipId: row.id,
          byId: caller.id,
          kind: 'REVOKED' as const,
          reason: dto.reason,
        })),
      });
      return rows.length;
    });
    return { revoked };
  }

  /** Marks one paid payment reversed and settles the payslip, under the payslip's lock; the one reversal writer. */
  private async reverseRow(
    tx: Prisma.TransactionClient,
    caller: Caller,
    id: string,
    payslipId: string,
    reason: string,
  ): Promise<DisbursementResponse> {
    const payslip = await lockPayslip(tx, payslipId, { inForce: false });
    // Guarded on PAID, so a second reversal racing this one gets 409.
    const { count } = await tx.payslipDisbursement.updateMany({
      where: { id, status: 'PAID' },
      data: {
        status: 'REVERSED',
        reverseReason: reason,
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
        note: reason,
        byId: caller.id,
      },
      select: { id: true },
    });
    await this.settle(tx, payslipId, netPayPaise(payslip));
    const row = await tx.payslipDisbursement.findUniqueOrThrow({
      where: { id },
      select: DISBURSEMENT_SELECT,
    });
    return toResponse(row);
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
