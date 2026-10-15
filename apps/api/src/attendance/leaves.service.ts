import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  isOwner,
  LEAVE_STATUS_LABEL,
  MAX_LEAVE_DAYS,
  type LeaveStatus,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { leaveScope } from '../common/data-scope.js';
import { indiaDay, sentenceDay, toDbDate } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateLeaveDto } from './dto/create-leave.dto.js';
import type { LeavePage, LeaveResponse } from './dto/leave.response.js';
import type { ListLeavesQuery } from './dto/list-leaves.query.js';

type Caller = Pick<SessionUser, 'id' | 'role'>;
/** The person acting, whose name goes in a notification sentence. */
type Actor = Caller & Pick<SessionUser, 'name'>;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The fields of `LeaveResponse`, plus the person's line for `canDecideLeave`. */
const LEAVE_SELECT = {
  id: true,
  code: true,
  startDate: true,
  endDate: true,
  reason: true,
  status: true,
  createdAt: true,
  user: { select: { ...PERSON_SELECT, reportsToId: true } },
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

/** Calendar days from `start` to `end`, both included. */
export function leaveDays(start: Date, end: Date): number {
  return Math.round((end.getTime() - start.getTime()) / DAY_MS) + 1;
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
  return `${by} asked for leave: ${leaveRange(start, end)} (${days} ${days === 1 ? 'day' : 'days'})`;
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
  const { user, statusChanges, ...fields } = row;
  const startDate = row.startDate.toISOString().slice(0, 10);
  return {
    ...fields,
    person: { id: user.id, name: user.name, role: user.role },
    startDate,
    endDate: row.endDate.toISOString().slice(0, 10),
    days: leaveDays(row.startDate, row.endDate),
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
  constructor(private readonly prisma: PrismaService) {}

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
   * Asks for leave as `PENDING` and writes the first audit row. 400 for dates in the wrong order
   * or more than `MAX_LEAVE_DAYS`; 409 when it overlaps the caller's own pending or approved
   * leave. The caller's row is locked first so two requests at once can't both pass the check.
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
    if (leaveDays(start, end) > MAX_LEAVE_DAYS) {
      throw new BadRequestException(
        `One request can cover at most ${MAX_LEAVE_DAYS} days. Split longer leave into several requests.`,
      );
    }
    const id = await this.prisma.$transaction(async (tx) => {
      // Row lock: Prisma can't express FOR UPDATE.
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${caller.id} FOR UPDATE`;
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
      const me = await tx.user.findUniqueOrThrow({
        where: { id: caller.id },
        select: { reportsTo: { select: { id: true, archivedAt: true } } },
      });
      const row = await tx.leaveRequest.create({
        data: {
          userId: caller.id,
          startDate: start,
          endDate: end,
          reason: dto.reason,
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
        await tx.notification.create({
          data: {
            userId: me.reportsTo.id,
            kind: 'LEAVE_ASKED',
            message: leaveAskedMessage(
              caller.name,
              dto.startDate,
              dto.endDate,
              leaveDays(start, end),
            ),
          },
        });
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
    await this.move(caller, leave, ['PENDING'], to, note, notify);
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
  ): Promise<void> {
    if (!allowed.includes(leave.status)) {
      throw new ConflictException(
        `This leave is already ${LEAVE_STATUS_LABEL[leave.status].toLowerCase()}.`,
      );
    }
    await this.prisma.$transaction(async (tx) => {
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
      if (notify) await tx.notification.create({ data: notify });
    });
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
