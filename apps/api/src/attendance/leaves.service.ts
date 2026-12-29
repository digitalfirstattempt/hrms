import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  EMPLOYEE_TYPE_LABEL,
  isOwner,
  LEAVE_STATUS_LABEL,
  MAX_LEAVE_DAYS,
  type EmployeeType,
  type LeaveStatus,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { leaveScope } from '../common/data-scope.js';
import {
  fromDbDate,
  indiaDay,
  sentenceDay,
  toDbDate,
} from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  baseAllowance,
  carriedDays,
  type AllowanceRule,
} from '../leave-policy/allowance.js';
import { lockLeaveTypes } from '../leave-policy/type-lock.js';
import { LeavePolicyService } from '../leave-policy/leave-policy.service.js';
import { countLeaveHalfDays } from '../leave-policy/working-days.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateLeaveDto } from './dto/create-leave.dto.js';
import type {
  LeaveBalancePage,
  LeavePage,
  LeaveResponse,
} from './dto/leave.response.js';
import type { ListLeavesQuery } from './dto/list-leaves.query.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import { createNotifications } from '../common/create-notifications.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;
/** The person acting, whose name goes in a notification sentence. */
type Actor = Caller & Pick<SessionUser, 'name'>;

/** Days from a count of half days: 3 half days = 1.5 days (exact, T-760, D-078). */
const halvesToDays = (halves: number) => halves / 2;

const DAY_MS = 24 * 60 * 60 * 1000;

/** A leave type with the rules a request is checked against: its allowance, carry-forward, pro-rating and who it is for (T-419, T-762, D-087). */
const LEAVE_TYPE_RULES = {
  id: true,
  name: true,
  paid: true,
  yearlyAllowanceDays: true,
  carryForwardDays: true,
  prorateFirstYear: true,
  appliesToEmployeeTypes: true,
  compOff: true,
} satisfies Prisma.LeaveTypeSelect;

type LeaveTypeRules = Prisma.LeaveTypeGetPayload<{
  select: typeof LEAVE_TYPE_RULES;
}>;

/** The fields of `LeaveResponse`, plus the person's line for `canDecideLeave`. */
const LEAVE_SELECT = {
  id: true,
  code: true,
  startDate: true,
  endDate: true,
  reason: true,
  halfDays: true,
  startHalf: true,
  endHalf: true,
  status: true,
  createdAt: true,
  leaveType: { select: LEAVE_TYPE_RULES },
  user: {
    select: { ...PERSON_SELECT, reportsToId: true, joiningDate: true },
  },
  // Bounded by the status rules: asked, at most one decision, at most one cancel.
  statusChanges: {
    select: {
      id: true,
      fromStatus: true,
      toStatus: true,
      note: true,
      createdAt: true,
      changedBy: { select: PERSON_SELECT },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.LeaveRequestSelect;

type LeaveRow = Prisma.LeaveRequestGetPayload<{ select: typeof LEAVE_SELECT }>;

const NOT_FOUND = 'This leave request was not found.';

/** A `startDate` filter for the leave that starts in India calendar year `year`. */
function yearOf(year: number): Prisma.LeaveRequestWhereInput {
  return {
    startDate: {
      gte: toDbDate(`${year}-01-01`),
      lte: toDbDate(`${year}-12-31`),
    },
  };
}

/**
 * Who may approve or reject leave (T-402, D-033): the person's own manager (one level up the
 * reporting line), or the Owner for anyone. The Owner has no one above them, so they decide
 * their own; nobody else ever decides their own.
 */
export function canDecideLeave(
  caller: Caller,
  person: { id: string; reportsToId: string | null },
): boolean {
  if (isOwner(caller.role)) return true;
  return person.reportsToId === caller.id;
}

/**
 * Whether `caller` may cancel this leave on `today` (`YYYY-MM-DD`): only their own, while it is
 * pending, or approved and not started yet. Leave already under way stays on the record.
 */
export function canCancelLeave(
  caller: Caller,
  leave: { userId: string; status: LeaveStatus; startDate: string },
  today: string,
): boolean {
  if (leave.userId !== caller.id) return false;
  if (leave.status === 'PENDING') return true;
  return leave.status === 'APPROVED' && leave.startDate > today;
}

/**
 * Calendar days from `start` to `end`, both included: the span a request covers, bounded by
 * `MAX_LEAVE_DAYS`. The days it uses are fewer when weekly offs and holidays fall inside it.
 */
export function calendarDays(start: Date, end: Date): number {
  return Math.round((end.getTime() - start.getTime()) / DAY_MS) + 1;
}

/** Whether a person of `employeeType` may ask for this type: no list = every type (T-762, D-087). */
function isForEmployeeType(
  type: { appliesToEmployeeTypes: EmployeeType[] },
  employeeType: EmployeeType,
): boolean {
  return (
    type.appliesToEmployeeTypes.length === 0 ||
    type.appliesToEmployeeTypes.includes(employeeType)
  );
}

function notForYouMessage(type: {
  name: string;
  appliesToEmployeeTypes: EmployeeType[];
}): string {
  const who = type.appliesToEmployeeTypes
    .map((t) => EMPLOYEE_TYPE_LABEL[t])
    .join(' and ');
  return `${type.name} is only for ${who} staff. Choose another leave type.`;
}

/**
 * The sentence that refuses a request over the yearly allowance, or null when it fits (T-419,
 * D-078). `allowanceDays` is the person's allowance for the year with carry-forward and pro-rating
 * applied (`allowancesFor`). Only a paid type with an allowance has a cap; unpaid and uncapped
 * types never refuse.
 */
export function overBalanceMessage(
  type: { name: string; paid: boolean },
  allowanceDays: number | null,
  usedDays: number,
  askedDays: number,
  year: number,
): string | null {
  if (!type.paid || allowanceDays === null) return null;
  if (usedDays + askedDays <= allowanceDays) return null;
  const left = Math.max(allowanceDays - usedDays, 0);
  return `You have ${left} of ${allowanceDays} days of ${type.name} left for ${year}, and this leave needs ${askedDays}.`;
}

/** "14 Oct 2026", or "14 Oct 2026 to 16 Oct 2026" for several days. */
function leaveRange(start: string, end: string): string {
  return start === end
    ? sentenceDay(start)
    : `${sentenceDay(start)} to ${sentenceDay(end)}`;
}

/** The sentence for the approver when someone asks for leave (T-418, D-019). */
export function leaveAskedMessage(
  by: string,
  start: string,
  end: string,
  days: number,
): string {
  return `${by} asked for leave: ${leaveRange(start, end)} (${days} ${days > 1 ? 'days' : 'day'})`;
}

/** The sentence for the person when their leave is approved or rejected (T-418, D-019). */
export function leaveDecidedMessage(
  by: string,
  to: 'APPROVED' | 'REJECTED',
  start: string,
  end: string,
  note: string | null,
): string {
  const base = `${by} ${to === 'APPROVED' ? 'approved' : 'rejected'} your leave: ${leaveRange(start, end)}`;
  return note ? `${base}. ${note}` : base;
}

/** The sentence for the approver when the person cancels leave they asked for (T-423, D-019). */
export function leaveCancelledMessage(
  by: string,
  start: string,
  end: string,
): string {
  return `${by} cancelled their leave: ${leaveRange(start, end)}`;
}

function toResponse(
  caller: Caller,
  row: LeaveRow,
  today: string,
): LeaveResponse {
  const { user, statusChanges, leaveType, halfDays, ...fields } = row;
  const startDate = row.startDate.toISOString().slice(0, 10);
  return {
    ...fields,
    days: halvesToDays(halfDays),
    person: { id: user.id, name: user.name, role: user.role },
    startDate,
    endDate: row.endDate.toISOString().slice(0, 10),
    leaveType: {
      id: leaveType.id,
      name: leaveType.name,
      paid: leaveType.paid,
    },
    createdAt: row.createdAt.toISOString(),
    history: statusChanges.map((change) => ({
      ...change,
      createdAt: change.createdAt.toISOString(),
    })),
    canDecide: row.status === 'PENDING' && canDecideLeave(caller, user),
    canCancel: canCancelLeave(
      caller,
      { userId: user.id, status: row.status, startDate },
      today,
    ),
  };
}

/** Leave requests with approval one level up and an audit row per change (T-402, D-033). */
@Injectable()
export class LeavesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: LeavePolicyService,
  ) {}

  /**
   * The caller's yearly balance on every leave type in use, for the India calendar year of `now`
   * (T-419, D-078): the allowance, the approved days used and what is left (null without a cap).
   */
  async balances(
    caller: Caller,
    query: PaginationQuery,
    now = new Date(),
  ): Promise<LeaveBalancePage> {
    const year = Number(indiaDay(now).slice(0, 4));
    const me = await this.prisma.user.findUniqueOrThrow({
      where: { id: caller.id },
      select: { employeeType: true, joiningDate: true },
    });
    // A type limited to other employee types is not the caller's to ask for.
    const where: Prisma.LeaveTypeWhereInput = {
      agencyId: caller.agencyId,
      active: true,
      OR: [
        { appliesToEmployeeTypes: { isEmpty: true } },
        { appliesToEmployeeTypes: { has: me.employeeType } },
      ],
    };
    const [types, total] = await this.prisma.$transaction([
      this.prisma.leaveType.findMany({
        where,
        select: LEAVE_TYPE_RULES,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.leaveType.count({ where }),
    ]);
    const used = await this.prisma.leaveRequest.groupBy({
      by: ['leaveTypeId'],
      where: {
        userId: caller.id,
        status: 'APPROVED',
        leaveTypeId: { in: types.map((t) => t.id) },
        ...yearOf(year),
      },
      _sum: { halfDays: true },
    });
    const usedBy = new Map(
      used.map((u) => [u.leaveTypeId, halvesToDays(u._sum.halfDays ?? 0)]),
    );
    const allowances = await this.allowancesFor(
      this.prisma,
      caller.id,
      me.joiningDate,
      types,
      year,
    );
    return {
      items: types.map((type) => {
        const usedDays = usedBy.get(type.id) ?? 0;
        const { allowanceDays: cap, carriedDays } = allowances.get(type.id) ?? {
          allowanceDays: null,
          carriedDays: 0,
        };
        return {
          leaveType: { id: type.id, name: type.name, paid: type.paid },
          year,
          allowanceDays: cap,
          carriedDays,
          usedDays,
          remainingDays: cap === null ? null : Math.max(cap - usedDays, 0),
        };
      }),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async list(
    caller: Caller,
    query: ListLeavesQuery,
    now = new Date(),
  ): Promise<LeavePage> {
    const filters: Prisma.LeaveRequestWhereInput[] = [leaveScope(caller)];
    if (query.status) filters.push({ status: query.status });
    if (query.userId) filters.push({ userId: query.userId });
    if (query.toDecide) {
      // The same rule as `canDecideLeave`, as a `where`.
      filters.push({ status: 'PENDING' });
      if (!isOwner(caller.role)) {
        filters.push({ user: { reportsToId: caller.id } });
      }
    }
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({
        OR: [{ reason: contains }, { user: { name: contains } }],
      });
    }
    const where: Prisma.LeaveRequestWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.leaveRequest.findMany({
        where,
        select: LEAVE_SELECT,
        orderBy: [{ startDate: 'desc' }, { code: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.leaveRequest.count({ where }),
    ]);
    const today = indiaDay(now);
    return {
      items: rows.map((row) => toResponse(caller, row, today)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Asks for leave as `PENDING` and writes the first audit row. 400 for dates in the wrong order,
   * more than `MAX_LEAVE_DAYS`, across New Year, an unknown or retired leave type, days that are
   * all weekly offs or holidays, or more days than the type's yearly allowance leaves; 409 when
   * it overlaps the caller's own pending or approved leave. The days it uses skip weekly offs and
   * holidays (D-078), count the first and/or last day as half when asked (T-760), and are stored
   * as half days. The caller's row is locked first so two requests at once
   * can't both pass the checks.
   */
  async create(
    caller: Actor,
    dto: CreateLeaveDto,
    now = new Date(),
  ): Promise<LeaveResponse> {
    const start = toDbDate(dto.startDate);
    const end = toDbDate(dto.endDate);
    if (end < start) {
      throw new BadRequestException(
        'The last day must be on or after the first day.',
      );
    }
    if (calendarDays(start, end) > MAX_LEAVE_DAYS) {
      throw new BadRequestException(
        `One request can cover at most ${MAX_LEAVE_DAYS} days. Split longer leave into several requests.`,
      );
    }
    if (dto.startDate.slice(0, 4) !== dto.endDate.slice(0, 4)) {
      throw new BadRequestException(
        'Leave can not run across New Year. Ask for each year as its own request.',
      );
    }
    if (dto.startDate === dto.endDate && dto.endHalf) {
      throw new BadRequestException(
        'For one day, ask for a half day with "Half day only". The last day can be a half day only on leave of two or more days.',
      );
    }
    const startHalf = Boolean(dto.startHalf);
    const endHalf = Boolean(dto.endHalf);
    const id = await this.prisma.$transaction(async (tx) => {
      // Row lock: Prisma can't express FOR UPDATE.
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${caller.id} FOR UPDATE`;
      const me = await tx.user.findUniqueOrThrow({
        where: { id: caller.id },
        select: {
          employeeType: true,
          joiningDate: true,
          department: true,
          reportsTo: { select: { id: true, archivedAt: true } },
        },
      });
      if (me.joiningDate && start < me.joiningDate) {
        throw new BadRequestException(
          `You joined on ${sentenceDay(fromDbDate(me.joiningDate))}. Leave can't start before that.`,
        );
      }
      // Shared lock: an Owner edit of the types that is committing finishes first, so the rules read next are current.
      await lockLeaveTypes(tx, 'shared');
      const type = await tx.leaveType.findFirst({
        where: {
          id: dto.leaveTypeId,
          agencyId: caller.agencyId,
          active: true,
        },
        select: LEAVE_TYPE_RULES,
      });
      if (!type) {
        throw new BadRequestException('Choose a leave type that is in use.');
      }
      if (!isForEmployeeType(type, me.employeeType)) {
        throw new BadRequestException(notForYouMessage(type));
      }
      const halfDays = countLeaveHalfDays(
        dto.startDate,
        dto.endDate,
        // Their own weekly offs (T-2331a, D-22331a); a holiday for another department is a working day for this person (T-2190, D-22190).
        await this.policy.rules(
          caller.agencyId,
          dto.startDate,
          dto.endDate,
          { id: caller.id, ...me },
          tx,
        ),
        { startHalf, endHalf },
      );
      const days = halvesToDays(halfDays);
      if (days === 0) {
        throw new BadRequestException(
          `${leaveRange(dto.startDate, dto.endDate)} ${dto.startDate === dto.endDate ? 'is a weekly off or a holiday' : 'are all weekly offs or holidays'}, so there is no leave to ask for.`,
        );
      }
      const year = Number(dto.startDate.slice(0, 4));
      const allowance = (
        await this.allowancesFor(tx, caller.id, me.joiningDate, [type], year)
      ).get(type.id);
      const over = overBalanceMessage(
        type,
        allowance?.allowanceDays ?? null,
        await this.approvedDays(tx, caller.id, type.id, year),
        days,
        year,
      );
      if (over) throw new BadRequestException(over);
      const overlap = await tx.leaveRequest.findFirst({
        where: {
          userId: caller.id,
          status: { in: ['PENDING', 'APPROVED'] },
          startDate: { lte: end },
          endDate: { gte: start },
        },
        select: { id: true },
      });
      if (overlap) {
        throw new ConflictException(
          'You already have leave asked for or approved on some of these days.',
        );
      }
      const row = await tx.leaveRequest.create({
        data: {
          userId: caller.id,
          startDate: start,
          endDate: end,
          reason: dto.reason,
          leaveTypeId: type.id,
          halfDays,
          startHalf,
          endHalf,
          statusChanges: {
            create: {
              fromStatus: null,
              toStatus: 'PENDING',
              changedById: caller.id,
            },
          },
        },
        select: { id: true },
      });
      // The approver is the person's direct manager (D-033). The Owner has none; an archived
      // manager can't read the bell, so nobody is told then.
      if (me.reportsTo && !me.reportsTo.archivedAt) {
        await createNotifications(tx, [
          {
            userId: me.reportsTo.id,
            kind: 'LEAVE_ASKED',
            message: leaveAskedMessage(
              caller.name,
              dto.startDate,
              dto.endDate,
              days,
            ),
          },
        ]);
      }
      return row.id;
    });
    return this.findOne(caller, id, now);
  }

  /**
   * Approves or rejects pending leave. 404 outside the caller's scope, 403 when they may see it but
   * not decide it, 409 when it is no longer pending (also when two people decide at once).
   */
  async decide(
    caller: Actor,
    id: string,
    to: 'APPROVED' | 'REJECTED',
    note: string | null,
    now = new Date(),
  ): Promise<LeaveResponse> {
    const leave = await this.visible(caller, id);
    if (!canDecideLeave(caller, leave.user)) {
      throw new ForbiddenException(
        leave.user.id === caller.id
          ? "You can't approve or reject your own leave. Your manager decides it."
          : 'Only their manager or the Owner can approve or reject this leave.',
      );
    }
    // Tell the person, unless they decided it themselves (the Owner deciding their own leave).
    const notify =
      leave.user.id === caller.id
        ? undefined
        : {
            userId: leave.user.id,
            kind: 'LEAVE_DECIDED' as const,
            message: leaveDecidedMessage(
              caller.name,
              to,
              leave.startDate.toISOString().slice(0, 10),
              leave.endDate.toISOString().slice(0, 10),
              note,
            ),
          };
    await this.move(
      caller,
      leave,
      ['PENDING'],
      to,
      note,
      notify,
      to === 'APPROVED'
        ? (tx) => this.assertWithinBalance(tx, leave)
        : undefined,
    );
    return this.findOne(caller, id, now);
  }

  /**
   * Cancels the caller's own leave while it is pending, or approved and not started yet, and tells
   * their direct manager (T-423, D-044): the one who was asked, or who approved it.
   */
  async cancel(
    caller: Actor,
    id: string,
    note: string | null,
    now = new Date(),
  ): Promise<LeaveResponse> {
    const leave = await this.visible(caller, id);
    if (leave.user.id !== caller.id) {
      throw new ForbiddenException('Only the person on leave can cancel it.');
    }
    const today = indiaDay(now);
    const startDate = leave.startDate.toISOString().slice(0, 10);
    if (
      !canCancelLeave(
        caller,
        { userId: leave.user.id, status: leave.status, startDate },
        today,
      )
    ) {
      throw new ConflictException(
        leave.status === 'APPROVED'
          ? 'This leave has already started, so it can no longer be cancelled.'
          : `This leave is already ${LEAVE_STATUS_LABEL[leave.status].toLowerCase()}.`,
      );
    }
    const manager = leave.user.reportsToId
      ? await this.prisma.user.findUnique({
          where: { id: leave.user.reportsToId },
          select: { id: true, archivedAt: true },
        })
      : null;
    // The Owner has no manager, and an archived manager can't read the bell: nobody is told then.
    const notify =
      manager && !manager.archivedAt
        ? {
            userId: manager.id,
            kind: 'LEAVE_CANCELLED' as const,
            message: leaveCancelledMessage(
              caller.name,
              startDate,
              leave.endDate.toISOString().slice(0, 10),
            ),
          }
        : undefined;
    await this.move(
      caller,
      leave,
      ['PENDING', 'APPROVED'],
      'CANCELLED',
      note,
      notify,
    );
    return this.findOne(caller, id, now);
  }

  private async findOne(
    caller: Caller,
    id: string,
    now: Date,
  ): Promise<LeaveResponse> {
    return toResponse(caller, await this.visible(caller, id), indiaDay(now));
  }

  /**
   * Moves the status from `leave.status` (one of `allowed`) to `to` and writes the audit row, in
   * one transaction, with the `notify` row when there is one (D-019). The update is guarded by
   * the status read, so a racing change gets 409.
   */
  private async move(
    caller: Caller,
    leave: LeaveRow,
    allowed: LeaveStatus[],
    to: LeaveStatus,
    note: string | null,
    notify?: {
      userId: string;
      kind: 'LEAVE_DECIDED' | 'LEAVE_CANCELLED';
      message: string;
    },
    beforeWrite?: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<void> {
    if (!allowed.includes(leave.status)) {
      throw new ConflictException(
        `This leave is already ${LEAVE_STATUS_LABEL[leave.status].toLowerCase()}.`,
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await beforeWrite?.(tx);
      const { count } = await tx.leaveRequest.updateMany({
        where: { id: leave.id, status: leave.status },
        data: { status: to },
      });
      if (count === 0) {
        throw new ConflictException(
          'Someone else just changed this leave. Refresh to see it.',
        );
      }
      await tx.leaveStatusChange.create({
        data: {
          leaveRequestId: leave.id,
          fromStatus: leave.status,
          toStatus: to,
          changedById: caller.id,
          note,
        },
      });
      if (notify) await createNotifications(tx, [notify]);
    });
  }

  /**
   * The person's allowance for each type in `year` (T-762, D-087): the yearly allowance, pro-rated
   * for a first year when the type says so, plus what the type carries over from the unused
   * part of the year before. `allowanceDays` is null without a cap; `carriedDays` is the part that
   * came from last year. Read, never stored: a policy change applies to the balance at once. The comp-off type's
   * allowance is the comp-off credits earned in `year` (T-2190, D-22190), with nothing carried.
   */
  private async allowancesFor(
    db: Prisma.TransactionClient,
    userId: string,
    joiningDate: Date | null,
    types: LeaveTypeRules[],
    year: number,
  ): Promise<
    Map<string, { allowanceDays: number | null; carriedDays: number }>
  > {
    const joined = joiningDate ? fromDbDate(joiningDate) : null;
    const carrying = types.filter(
      (t) => t.paid && t.yearlyAllowanceDays !== null && t.carryForwardDays > 0,
    );
    const usedLast =
      carrying.length === 0
        ? []
        : await db.leaveRequest.groupBy({
            by: ['leaveTypeId'],
            where: {
              userId,
              status: 'APPROVED',
              leaveTypeId: { in: carrying.map((t) => t.id) },
              ...yearOf(year - 1),
            },
            _sum: { halfDays: true },
          });
    const usedLastBy = new Map(
      usedLast.map((u) => [u.leaveTypeId, halvesToDays(u._sum.halfDays ?? 0)]),
    );
    const earned = types.some((t) => t.compOff)
      ? halvesToDays(
          (
            await db.compOffCredit.aggregate({
              where: {
                userId,
                day: {
                  gte: toDbDate(`${year}-01-01`),
                  lte: toDbDate(`${year}-12-31`),
                },
              },
              _sum: { halfDays: true },
            })
          )._sum.halfDays ?? 0,
        )
      : 0;
    return new Map(
      types.map((type) => {
        if (type.compOff) {
          return [type.id, { allowanceDays: earned, carriedDays: 0 }];
        }
        const rule: AllowanceRule = type.paid
          ? type
          : { ...type, yearlyAllowanceDays: null };
        const base = baseAllowance(rule, year, joined);
        const carried = carriedDays(
          rule,
          year,
          joined,
          usedLastBy.get(type.id) ?? 0,
        );
        return [
          type.id,
          {
            allowanceDays: base === null ? null : base + carried,
            carriedDays: carried,
          },
        ];
      }),
    );
  }

  /** Approved days of one type that start in `year`, for one person. */
  private async approvedDays(
    tx: Prisma.TransactionClient,
    userId: string,
    leaveTypeId: string,
    year: number,
  ): Promise<number> {
    const { _sum } = await tx.leaveRequest.aggregate({
      where: { userId, leaveTypeId, status: 'APPROVED', ...yearOf(year) },
      _sum: { halfDays: true },
    });
    return halvesToDays(_sum.halfDays ?? 0);
  }

  /**
   * Approving must not take the person over the yearly allowance either: two requests asked
   * while the balance was enough could together be too much. The person's row is locked, as in
   * `create`, so an approval can't race a request. 409 with the same sentence as the refusal.
   */
  private async assertWithinBalance(
    tx: Prisma.TransactionClient,
    leave: LeaveRow,
  ): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${leave.user.id} FOR UPDATE`;
    // The type was read before this transaction began: read its rules again under the shared lock, so
    // an Owner edit that committed in between (or is committing now) is the one the balance follows.
    await lockLeaveTypes(tx, 'shared');
    const type = await tx.leaveType.findUniqueOrThrow({
      where: { id: leave.leaveType.id },
      select: LEAVE_TYPE_RULES,
    });
    const year = Number(fromDbDate(leave.startDate).slice(0, 4));
    const allowance = (
      await this.allowancesFor(
        tx,
        leave.user.id,
        leave.user.joiningDate,
        [type],
        year,
      )
    ).get(type.id);
    const over = overBalanceMessage(
      type,
      allowance?.allowanceDays ?? null,
      await this.approvedDays(tx, leave.user.id, type.id, year),
      halvesToDays(leave.halfDays),
      year,
    );
    if (over) throw new ConflictException(over);
  }

  /** A leave request in the caller's scope, or 404 (out of scope looks like missing). */
  private async visible(caller: Caller, id: string): Promise<LeaveRow> {
    const row = await this.prisma.leaveRequest.findFirst({
      where: { AND: [{ id }, leaveScope(caller)] },
      select: LEAVE_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return row;
  }
}
