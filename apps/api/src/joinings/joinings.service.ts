import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { JOINING_DOCUMENT_TYPES } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { joiningScope, submissionScope } from '../common/data-scope.js';
import {
  addDays,
  fromDbDate,
  nextMonthStartOf,
  toDbDate,
} from '../common/date-only.js';
import {
  LIVE_SUBMISSION,
  SUBMISSION_BRIEF_SELECT,
  submissionSearch,
} from '../common/live-submission.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { NO_SUBMISSION } from '../submissions/submission-messages.js';
import { maturesOn } from '../invoices/maturity.js';
import { moveDuePayout } from '../vendor-payouts/payout-sync.js';
import type { CreateJoiningDto } from './dto/create-joining.dto.js';
import type {
  JoiningChangePage,
  JoiningPage,
  JoiningResponse,
} from './dto/joining.response.js';
import type { ListJoiningsQuery } from './dto/list-joinings.query.js';
import type { UpdateJoiningDto } from './dto/update-joining.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role'>;

const NOT_FOUND = 'This joining was not found.';
export const NOT_SELECTED =
  'Only a selected candidate can be given a joining date.';
export const ALREADY_SCHEDULED =
  'This candidate already has a joining date. Change it instead.';
export const SAME_DATE = 'This is already the joining date.';
export const CHANGED_MEANWHILE =
  'Someone else just changed this joining date. Refresh to see it.';

const PERSON = { select: { id: true, name: true } } as const;

const JOINING_SELECT = {
  id: true,
  joiningDate: true,
  annualCtcPaise: true,
  billingDays: true,
  submission: { select: SUBMISSION_BRIEF_SELECT },
  createdBy: PERSON,
  createdAt: true,
  /** Documents ticked off (T-768, D-121); the pending count is the list's length minus this. */
  _count: {
    select: { documents: { where: { status: { not: 'PENDING' } } } },
  },
} satisfies Prisma.JoiningSelect;

type JoiningRow = Prisma.JoiningGetPayload<{ select: typeof JOINING_SELECT }>;

function toResponse({ _count, ...row }: JoiningRow): JoiningResponse {
  return {
    ...row,
    pendingDocuments: JOINING_DOCUMENT_TYPES.length - _count.documents,
    joiningDate: fromDbDate(row.joiningDate) as string,
    maturesOn: maturesOn(row.joiningDate, row.billingDays),
    createdAt: row.createdAt.toISOString(),
  };
}

/** The `joiningDate` filter for `month`, or `from` and `to` (both days included). */
export function dateFilter(
  query: Pick<ListJoiningsQuery, 'month' | 'from' | 'to'>,
): Prisma.DateTimeFilter | undefined {
  const where: Prisma.DateTimeFilter = {};
  if (query.month) {
    const first = `${query.month}-01`;
    where.gte = toDbDate(first);
    where.lt = toDbDate(nextMonthStartOf(first));
  }
  if (query.from) {
    const from = toDbDate(query.from);
    where.gte = where.gte && where.gte > from ? where.gte : from;
  }
  if (query.to) {
    const next = toDbDate(addDays(query.to, 1));
    where.lt = where.lt && where.lt < next ? where.lt : next;
  }
  return Object.keys(where).length > 0 ? where : undefined;
}

/**
 * Joining dates (T-305, D-037). A joining is scheduled for a candidate at Selected and can be
 * moved; each date change writes a `joining_changes` row. Whether the candidate joined stays a
 * manual stage move to Joined (`POST /submissions/:id/move`).
 */
@Injectable()
export class JoiningsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(caller: Caller, query: ListJoiningsQuery): Promise<JoiningPage> {
    const filters: Prisma.JoiningWhereInput[] = [
      joiningScope(caller),
      { submission: LIVE_SUBMISSION },
    ];
    const date = dateFilter(query);
    if (date) filters.push({ joiningDate: date });
    if (query.submissionId) filters.push({ submissionId: query.submissionId });
    if (query.q) {
      filters.push({ submission: submissionSearch(query.q) });
    }
    const where: Prisma.JoiningWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.joining.findMany({
        where,
        select: JOINING_SELECT,
        orderBy: [{ joiningDate: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.joining.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async findOne(caller: Caller, id: string): Promise<JoiningResponse> {
    return toResponse(await this.visible(caller, id));
  }

  /**
   * Gives a selected candidate a joining date, and writes the first change-log row with it.
   * 404 outside the caller's scope, 400 unless the stage is Selected, 409 when the candidate
   * already has one. The stage is not changed: Joined stays a manual move.
   */
  async create(
    caller: Caller,
    dto: CreateJoiningDto,
  ): Promise<JoiningResponse> {
    const submission = await this.prisma.submission.findFirst({
      where: {
        AND: [
          { id: dto.submissionId },
          submissionScope(caller),
          LIVE_SUBMISSION,
        ],
      },
      select: {
        id: true,
        stage: true,
        joining: { select: { id: true } },
        requirement: { select: { client: { select: { billingDays: true } } } },
      },
    });
    if (!submission) throw new NotFoundException(NO_SUBMISSION);
    if (submission.stage !== 'SELECTED') {
      throw new BadRequestException(NOT_SELECTED);
    }
    if (submission.joining) throw new ConflictException(ALREADY_SCHEDULED);
    const joiningDate = toDbDate(dto.joiningDate);
    try {
      const created = await this.prisma.joining.create({
        data: {
          submissionId: submission.id,
          joiningDate,
          annualCtcPaise: dto.annualCtcPaise,
          // The client's days now, kept on the placement (T-802).
          billingDays: submission.requirement.client.billingDays ?? 0,
          createdById: caller.id,
          changes: {
            create: {
              fromDate: null,
              toDate: joiningDate,
              changedById: caller.id,
              note: dto.note,
            },
          },
        },
        select: { id: true },
      });
      return await this.findOne(caller, created.id);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(ALREADY_SCHEDULED);
      }
      throw error;
    }
  }

  /**
   * Moves the joining date (a re-done date) and logs who, when, from, to and why. A body may also
   * enter or change the offered CTC (T-702, D-100); a CTC-only change keeps the date and writes no
   * change-log row. A payout already raised keeps the CTC it was raised on. A moved date moves the
   * due day of the joining's vendor payout that is still due, in the same transaction (T-764).
   */
  async update(
    caller: Caller,
    id: string,
    dto: UpdateJoiningDto,
  ): Promise<JoiningResponse> {
    const current = await this.visible(caller, id);
    const joiningDate = toDbDate(dto.joiningDate);
    const dateMoved = joiningDate.getTime() !== current.joiningDate.getTime();
    const ctcChanged =
      dto.annualCtcPaise !== undefined &&
      dto.annualCtcPaise !== current.annualCtcPaise;
    if (!dateMoved && !ctcChanged) {
      throw new BadRequestException(SAME_DATE);
    }
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.joining.updateMany({
        where: { id, joiningDate: current.joiningDate },
        data: { joiningDate, annualCtcPaise: dto.annualCtcPaise },
      });
      if (count === 0) throw new ConflictException(CHANGED_MEANWHILE);
      if (!dateMoved) return;
      await tx.joiningChange.create({
        data: {
          joiningId: id,
          fromDate: current.joiningDate,
          toDate: joiningDate,
          changedById: caller.id,
          note: dto.note ?? null,
        },
      });
      await moveDuePayout(tx, {
        joiningId: id,
        from: fromDbDate(current.joiningDate),
        to: dto.joiningDate,
        userId: caller.id,
      });
    });
    return this.findOne(caller, id);
  }

  /** The change log of one joining, newest first, paginated. */
  async changes(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<JoiningChangePage> {
    await this.visible(caller, id);
    const where: Prisma.JoiningChangeWhereInput = { joiningId: id };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.joiningChange.findMany({
        where,
        select: {
          id: true,
          fromDate: true,
          toDate: true,
          note: true,
          changedBy: PERSON,
          createdAt: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.joiningChange.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({
        ...row,
        fromDate: fromDbDate(row.fromDate),
        toDate: fromDbDate(row.toDate) as string,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** 404 unless the joining is of a live submission in the caller's scope. */
  async assertVisible(caller: Caller, id: string): Promise<void> {
    const row = await this.prisma.joining.findFirst({
      where: {
        AND: [{ id }, joiningScope(caller), { submission: LIVE_SUBMISSION }],
      },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
  }

  /** A joining of an active submission in the caller's scope, or 404. */
  private async visible(caller: Caller, id: string): Promise<JoiningRow> {
    const row = await this.prisma.joining.findFirst({
      where: {
        AND: [{ id }, joiningScope(caller), { submission: LIVE_SUBMISSION }],
      },
      select: JOINING_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return row;
  }
}
