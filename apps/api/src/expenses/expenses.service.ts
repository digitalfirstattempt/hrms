import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  EXPENSE_STATUS_LABEL,
  isManager,
  isOwner,
  type ExpenseStatus,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { createNotifications } from '../common/create-notifications.js';
import { expenseScope } from '../common/data-scope.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { formatRupees } from '../payments/rupees.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { approvedInMonthWhere } from './approved-in-month.js';
import type { CreateExpenseDto } from './dto/create-expense.dto.js';
import type { ExpensePage, ExpenseResponse } from './dto/expense.response.js';
import type { ListExpensesQuery } from './dto/list-expenses.query.js';

type Caller = Pick<
  SessionUser,
  'id' | 'role' | 'name' | 'reportsToId' | 'agencyId'
>;

const PERSON = { select: { id: true, name: true, role: true } } as const;

/** The fields of `ExpenseResponse`, plus the submitter's line for `canDecideExpense`. */
const EXPENSE_SELECT = {
  id: true,
  code: true,
  title: true,
  category: true,
  amountPaise: true,
  spentOn: true,
  notes: true,
  status: true,
  createdAt: true,
  submittedBy: {
    select: { id: true, name: true, role: true, reportsToId: true },
  },
  // Bounded by the status rules: one row when logged, one when decided.
  statusChanges: {
    select: {
      id: true,
      fromStatus: true,
      toStatus: true,
      note: true,
      createdAt: true,
      changedBy: PERSON,
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.ExpenseSelect;

type ExpenseRow = Prisma.ExpenseGetPayload<{ select: typeof EXPENSE_SELECT }>;

const NOT_FOUND = 'This expense was not found.';

/**
 * Who may approve or reject an expense (T-503): the Owner any expense, a Manager one logged by
 * a direct report (Accounts reports to a Manager). Nobody else, and a Manager never their own.
 * The Owner has no one above them, so they decide their own expenses.
 */
export function canDecideExpense(
  caller: Pick<SessionUser, 'id' | 'role' | 'agencyId'>,
  submitter: { id: string; reportsToId: string | null },
): boolean {
  if (isOwner(caller.role)) return true;
  if (isManager(caller.role)) return submitter.reportsToId === caller.id;
  return false;
}

function toResponse(caller: Caller, row: ExpenseRow): ExpenseResponse {
  const { submittedBy, statusChanges, ...fields } = row;
  return {
    ...fields,
    spentOn: fromDbDate(row.spentOn),
    createdAt: row.createdAt.toISOString(),
    submittedBy: {
      id: submittedBy.id,
      name: submittedBy.name,
      role: submittedBy.role,
    },
    history: statusChanges.map((change) => ({
      ...change,
      createdAt: change.createdAt.toISOString(),
    })),
    canDecide:
      row.status === 'PENDING' && canDecideExpense(caller, submittedBy),
  };
}

@Injectable()
export class ExpensesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(caller: Caller, query: ListExpensesQuery): Promise<ExpensePage> {
    const filters: Prisma.ExpenseWhereInput[] = [
      expenseScope(caller),
      { archivedAt: null },
    ];
    if (query.status) filters.push({ status: query.status });
    if (query.category) filters.push({ category: query.category });
    if (query.approvedMonth) {
      filters.push(approvedInMonthWhere(query.approvedMonth));
    }
    if (query.from) filters.push({ spentOn: { gte: toDbDate(query.from) } });
    if (query.to) filters.push({ spentOn: { lte: toDbDate(query.to) } });
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({ OR: [{ title: contains }, { notes: contains }] });
    }
    const where: Prisma.ExpenseWhereInput = { AND: filters };
    // A rejected expense is not money spent (D-063): the total skips it unless the list is
    // filtered to rejected. The rows and their count are unchanged.
    const sumWhere: Prisma.ExpenseWhereInput = query.status
      ? where
      : { AND: [where, { status: { not: 'REJECTED' } }] };
    const [rows, total, sum] = await this.prisma.$transaction([
      this.prisma.expense.findMany({
        where,
        select: EXPENSE_SELECT,
        orderBy: [{ spentOn: 'desc' }, { code: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.expense.count({ where }),
      this.prisma.expense.aggregate({
        where: sumWhere,
        _sum: { amountPaise: true },
      }),
    ]);
    return {
      items: rows.map((row) => toResponse(caller, row)),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalAmountPaise: sum._sum.amountPaise ?? 0,
    };
  }

  async findOne(caller: Caller, id: string): Promise<ExpenseResponse> {
    return toResponse(caller, await this.visible(caller, id));
  }

  /** Logs an expense as `PENDING` and writes the first audit row, together. 400 for a date after today in India. */
  async create(
    caller: Caller,
    dto: CreateExpenseDto,
    now: Date = new Date(),
  ): Promise<ExpenseResponse> {
    if (dto.spentOn > indiaDay(now)) {
      throw new BadRequestException("The date spent can't be in the future.");
    }
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.expense.create({
        data: {
          title: dto.title,
          category: dto.category,
          amountPaise: dto.amountPaise,
          spentOn: toDbDate(dto.spentOn),
          notes: dto.notes ?? null,
          submittedById: caller.id,
          statusChanges: {
            create: {
              fromStatus: null,
              toStatus: 'PENDING',
              changedById: caller.id,
            },
          },
        },
        select: EXPENSE_SELECT,
      });
      // The approver is whoever `canDecideExpense` names: the submitter's direct manager, or the Owner above
      // a Manager. The Owner has no one above them, so their own expense tells nobody.
      const approver = caller.reportsToId
        ? await tx.user.findFirst({
            where: { id: caller.reportsToId, archivedAt: null },
            select: { id: true, role: true, agencyId: true },
          })
        : null;
      if (approver && canDecideExpense(approver, caller)) {
        await createNotifications(tx, [
          {
            userId: approver.id,
            kind: 'EXPENSE_ASKED',
            message: `${caller.name} logged an expense for your approval: ${dto.title}, ${formatRupees(dto.amountPaise)}.`,
          },
        ]);
      }
      return created;
    });
    return toResponse(caller, row);
  }

  /**
   * Approves or rejects a pending expense. 404 outside the caller's scope, 403 when they may see
   * it but not decide it, 409 when it is no longer pending (also when two people decide at once).
   * The status change and its audit row are written in one transaction.
   */
  async decide(
    caller: Caller,
    id: string,
    to: Exclude<ExpenseStatus, 'PENDING'>,
    note: string | null,
  ): Promise<ExpenseResponse> {
    const expense = await this.visible(caller, id);
    if (!canDecideExpense(caller, expense.submittedBy)) {
      throw new ForbiddenException(
        expense.submittedBy.id === caller.id
          ? "You can't approve or reject your own expense. The Owner decides it."
          : "Only the submitter's manager or the Owner can approve or reject this expense.",
      );
    }
    if (expense.status !== 'PENDING') {
      throw new ConflictException(
        `This expense is already ${EXPENSE_STATUS_LABEL[expense.status].toLowerCase()}.`,
      );
    }

    await this.prisma.$transaction(async (tx) => {
      // Only a still-pending row changes, so a second decision racing this one gets 409.
      const { count } = await tx.expense.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: to },
      });
      if (count === 0) {
        throw new ConflictException(
          'Someone else just decided this expense. Refresh to see it.',
        );
      }
      await tx.expenseStatusChange.create({
        data: {
          expenseId: id,
          fromStatus: 'PENDING',
          toStatus: to,
          changedById: caller.id,
          note,
        },
      });
      // The Owner deciding their own expense tells nobody.
      if (expense.submittedBy.id !== caller.id) {
        await createNotifications(tx, [
          {
            userId: expense.submittedBy.id,
            kind: 'EXPENSE_DECIDED',
            message: `${caller.name} ${to === 'APPROVED' ? 'approved' : 'rejected'} your expense: ${expense.title}.`,
          },
        ]);
      }
    });
    return this.findOne(caller, id);
  }

  /** An active expense in the caller's scope, or 404 (out of scope looks like missing). */
  private async visible(caller: Caller, id: string): Promise<ExpenseRow> {
    const row = await this.prisma.expense.findFirst({
      where: { AND: [{ id }, expenseScope(caller), { archivedAt: null }] },
      select: EXPENSE_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return row;
  }
}
