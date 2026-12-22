import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  DEFAULT_CYCLE_START_DAY,
  OVERTIME_STANDARD_MINUTES_DEFAULT,
  PAYROLL_CYCLE_VERSIONS_MAX,
  cycleWindow,
  inForcePerScope,
  isEmployeeType,
  type PolicySubject,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
import { POLICY_SUBJECT_SELECT, storedScope } from '../common/policy-scope.js';
import {
  addDays,
  fromDbDate,
  indiaDay,
  isRealDay,
  monthStartOf,
  toDbDate,
} from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { readFrom } from '../payroll/period-reads.js';
import { approvedSettlementsOf, settledPay } from '../payroll/settled-pay.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreatePayrollCyclePolicyDto } from './dto/create-payroll-cycle-policy.dto.js';
import type {
  PayrollCycleForMonthResponse,
  PayrollCyclePolicyPage,
  PayrollCyclePolicyResponse,
} from './dto/payroll-cycle-policy.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const SELECT = {
  id: true,
  version: true,
  scopeKind: true,
  scopeValue: true,
  scopeLabel: true,
  scopeUser: { select: { id: true, name: true } },
  effectiveFrom: true,
  cycleStartDay: true,
  overtimeMultiplierBp: true,
  overtimeStandardMinutes: true,
  unpaidLeaveDeducts: true,
  reason: true,
  createdAt: true,
  createdBy: { select: { name: true } },
} satisfies Prisma.PayrollCyclePolicySelect;

type Row = Prisma.PayrollCyclePolicyGetPayload<{ select: typeof SELECT }>;

/** The scope and rule columns every lookup of the version in force reads. */
export const CYCLE_VERSION_SELECT = {
  version: true,
  scopeKind: true,
  scopeValue: true,
  effectiveFrom: true,
  cycleStartDay: true,
  overtimeMultiplierBp: true,
  overtimeStandardMinutes: true,
  unpaidLeaveDeducts: true,
} satisfies Prisma.PayrollCyclePolicySelect;

const TAKEN =
  'A version for these people already starts on that day. Pick another date.';

function toResponse(
  row: Row,
  inForceIds: ReadonlySet<string>,
): PayrollCyclePolicyResponse {
  return {
    id: row.id,
    version: row.version,
    scopeKind: row.scopeKind,
    department: row.scopeKind === 'DEPARTMENT' ? row.scopeLabel : null,
    employeeType:
      row.scopeKind === 'EMPLOYEE_TYPE' && isEmployeeType(row.scopeValue)
        ? row.scopeValue
        : null,
    person: row.scopeUser,
    effectiveFrom: fromDbDate(row.effectiveFrom),
    cycleStartDay: row.cycleStartDay,
    overtimeMultiplierBp: row.overtimeMultiplierBp,
    overtimeStandardMinutes: row.overtimeStandardMinutes,
    unpaidLeaveDeducts: row.unpaidLeaveDeducts,
    reason: row.reason,
    createdByName: row.createdBy.name,
    createdAt: row.createdAt.toISOString(),
    inForce: inForceIds.has(row.id),
  };
}

/**
 * Dated, versioned payroll cycle rules (T-1636, D-1161). Versions are append-only: a change is a new version with an effective
 * date today or later, so a past cycle keeps the version it ran with. The version in force on a day is the latest one whose
 * date is on or before it (`cyclePolicyInForce`). No version means the calendar month. A version may be scoped to a
 * department, employee group or employee (T-2149, D-2149); for a person the most specific scope with a version wins.
 */
@Injectable()
export class PayrollCyclePolicyService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: PaginationQuery,
    now = new Date(),
  ): Promise<PayrollCyclePolicyPage> {
    const where = { agencyId: caller.agencyId };
    const [rows, total, all] = await this.prisma.$transaction([
      this.prisma.payrollCyclePolicy.findMany({
        where,
        select: SELECT,
        orderBy: [{ effectiveFrom: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.payrollCyclePolicy.count({ where }),
      this.prisma.payrollCyclePolicy.findMany({
        where,
        select: {
          id: true,
          scopeKind: true,
          scopeValue: true,
          effectiveFrom: true,
          cycleStartDay: true,
        },
        // `create` caps an agency's versions, so this reads them all.
        take: PAYROLL_CYCLE_VERSIONS_MAX,
      }),
    ]);
    const current = new Set(
      inForcePerScope(
        all.map((r) => ({ ...r, effectiveFrom: fromDbDate(r.effectiveFrom) })),
        indiaDay(now),
      ).map((v) => v.id),
    );
    return {
      items: rows.map((r) => toResponse(r, current)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * The cycle a month runs with, from the version in force on the cycle's own first day (T-1722). With `userId`, the
   * cycle of that person (T-2149): the most specific scope with a version for the cycle; without, the agency's.
   */
  async forMonth(
    caller: Caller,
    month: string,
    userId?: string,
  ): Promise<PayrollCycleForMonthResponse> {
    let subject: PolicySubject | null = null;
    if (userId) {
      subject = await this.prisma.user.findFirst({
        where: { id: userId, ...inAgency(caller), archivedAt: null },
        select: POLICY_SUBJECT_SELECT,
      });
      if (!subject) throw new NotFoundException('This person was not found.');
    }
    const rows = await this.prisma.payrollCyclePolicy.findMany({
      where: {
        agencyId: caller.agencyId,
        ...(subject ? {} : { scopeKind: 'AGENCY' as const }),
      },
      select: CYCLE_VERSION_SELECT,
      take: PAYROLL_CYCLE_VERSIONS_MAX,
    });
    const {
      version,
      first: windowFirst,
      last,
    } = cycleWindow(
      rows.map((r) => ({ ...r, effectiveFrom: fromDbDate(r.effectiveFrom) })),
      month,
      // No person: only agency versions were read, and they reach anyone, so any subject picks the same one.
      subject ?? { id: '', department: null, employeeType: 'FULL_TIME' },
    );
    const first = subject
      ? await this.readFromOf(subject.id, month, windowFirst)
      : windowFirst;
    const cycleStartDay = version?.cycleStartDay ?? DEFAULT_CYCLE_START_DAY;
    return {
      month,
      cycleStartDay,
      overtimeMultiplierBp: version?.overtimeMultiplierBp ?? null,
      overtimeStandardMinutes:
        version?.overtimeStandardMinutes ?? OVERTIME_STANDARD_MINUTES_DEFAULT,
      unpaidLeaveDeducts: version?.unpaidLeaveDeducts ?? true,
      first,
      last,
      version: version?.version ?? null,
      scopeKind: version?.scopeKind ?? 'AGENCY',
    };
  }

  /** The day a person's payroll month reads from: after the last day their earlier pay read, as the run does (D-1738, T-2507). */
  private async readFromOf(
    userId: string,
    month: string,
    windowFirst: string,
  ): Promise<string> {
    const [lastPayslip, settlements] = await Promise.all([
      this.prisma.payslip.findFirst({
        where: {
          userId,
          month: toDbDate(monthStartOf(addDays(`${month}-01`, -1))),
          weekStart: null,
          archivedAt: null,
        },
        select: { readThrough: true },
      }),
      approvedSettlementsOf(this.prisma, [userId], month),
    ]);
    return readFrom({
      windowFirst,
      monthStart: `${month}-01`,
      lastPayslip,
      settledThrough: settledPay(settlements, month).lastMonthThrough,
    });
  }

  async create(
    caller: Caller,
    dto: CreatePayrollCyclePolicyDto,
    now = new Date(),
  ): Promise<PayrollCyclePolicyResponse> {
    if (!isRealDay(dto.effectiveFrom)) {
      throw new BadRequestException('Enter a real effective date.');
    }
    if (dto.effectiveFrom < indiaDay(now)) {
      throw new BadRequestException(
        'The effective date cannot be in the past. Earlier cycles keep the rules they ran with.',
      );
    }
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        // Lock the agency so two saves cannot both pass the cap.
        await tx.$queryRaw`SELECT "id" FROM "agencies" WHERE "id" = ${caller.agencyId} FOR UPDATE`;
        const count = await tx.payrollCyclePolicy.count({
          where: { agencyId: caller.agencyId },
        });
        if (count >= PAYROLL_CYCLE_VERSIONS_MAX) {
          throw new UnprocessableEntityException(
            `An agency can hold at most ${PAYROLL_CYCLE_VERSIONS_MAX} payroll cycle versions. Ask support to clear old ones.`,
          );
        }
        const scope = await storedScope(tx, caller, dto);
        const latest = await tx.payrollCyclePolicy.aggregate({
          where: { agencyId: caller.agencyId },
          _max: { version: true },
        });
        return tx.payrollCyclePolicy.create({
          data: {
            agencyId: caller.agencyId,
            version: (latest._max.version ?? 0) + 1,
            ...scope,
            effectiveFrom: toDbDate(dto.effectiveFrom),
            cycleStartDay: dto.cycleStartDay,
            overtimeMultiplierBp: dto.overtimeMultiplierBp ?? null,
            overtimeStandardMinutes:
              dto.overtimeStandardMinutes ?? OVERTIME_STANDARD_MINUTES_DEFAULT,
            unpaidLeaveDeducts: dto.unpaidLeaveDeducts ?? true,
            reason: dto.reason,
            createdById: caller.id,
          },
          select: SELECT,
        });
      });
      return toResponse(row, new Set());
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(TAKEN);
      throw error;
    }
  }
}
