import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { InterviewStatus, Stage } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { interviewScope, submissionScope } from '../common/data-scope.js';
import { addDays, indiaDay } from '../common/date-only.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { advanceStage } from '../submissions/stage-move.js';
import type { CreateInterviewDto } from './dto/create-interview.dto.js';
import type { ListInterviewsQuery } from './dto/list-interviews.query.js';
import type {
  InterviewChangePage,
  InterviewPage,
  InterviewResponse,
} from './dto/interview.response.js';
import type { UpdateInterviewDto } from './dto/update-interview.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role'>;

const NOT_FOUND = 'This interview was not found.';
export const NO_SUBMISSION = 'This candidate was not found in the pipeline.';
export const DROPPED =
  'This candidate is dropped, so no interview can be scheduled.';
export const COMPLETED_FIRST =
  'A completed interview cannot be moved to another time. Set it back to scheduled first.';
export const CHANGED_MEANWHILE =
  'Someone else just changed this interview. Refresh to see it.';
export const roundTaken = (round: number) =>
  `Round ${round} already exists for this candidate. Reschedule it instead.`;

const PERSON = { select: { id: true, name: true } } as const;

const INTERVIEW_SELECT = {
  id: true,
  round: true,
  scheduledAt: true,
  status: true,
  location: true,
  interviewerName: true,
  notes: true,
  submission: {
    select: {
      id: true,
      stage: true,
      candidate: {
        select: { id: true, code: true, name: true, currentCompany: true },
      },
      requirement: {
        select: {
          id: true,
          code: true,
          title: true,
          client: { select: { id: true, name: true } },
        },
      },
    },
  },
  createdBy: PERSON,
  createdAt: true,
} satisfies Prisma.InterviewSelect;

type InterviewRow = Prisma.InterviewGetPayload<{
  select: typeof INTERVIEW_SELECT;
}>;

/** Interviews of submissions on the board: not archived, nor the candidate or requirement. */
const ACTIVE: Prisma.InterviewWhereInput = {
  submission: {
    archivedAt: null,
    candidate: { archivedAt: null },
    requirement: { archivedAt: null },
  },
};

function toResponse(row: InterviewRow): InterviewResponse {
  return {
    ...row,
    scheduledAt: row.scheduledAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}

/** The round a new interview gets: one after the candidate's last round (1 for the first). */
export function nextRound(lastRound: number | null): number {
  return (lastRound ?? 0) + 1;
}

/** The pipeline stage an interview status moves the candidate to; null leaves the stage alone. */
export function stageForStatus(status: InterviewStatus): Stage | null {
  switch (status) {
    case 'SCHEDULED':
      return 'INTERVIEW_SCHEDULED';
    case 'COMPLETED':
      return 'INTERVIEW_COMPLETED';
    default:
      return null;
  }
}

/** The instants an India day (`YYYY-MM-DD`) starts and the next one starts. */
export function dayRange(day: string): { gte: Date; lt: Date } {
  return {
    gte: new Date(`${day}T00:00:00+05:30`),
    lt: new Date(`${addDays(day, 1)}T00:00:00+05:30`),
  };
}

/** The `scheduledAt` filter and sort for `when`, `from` and `to`. */
export function timeFilter(
  query: Pick<ListInterviewsQuery, 'when' | 'from' | 'to'>,
  now: Date,
): { where: Prisma.DateTimeFilter | undefined; order: 'asc' | 'desc' } {
  const where: Prisma.DateTimeFilter = {};
  let order: 'asc' | 'desc' = 'desc';
  if (query.when === 'TODAY') {
    Object.assign(where, dayRange(indiaDay(now)));
    order = 'asc';
  } else if (query.when === 'UPCOMING') {
    where.gte = now;
    order = 'asc';
  } else if (query.when === 'PAST') {
    where.lt = now;
  }
  if (query.from) {
    const from = dayRange(query.from).gte;
    where.gte = where.gte && where.gte > from ? where.gte : from;
  }
  if (query.to) {
    const to = dayRange(query.to).lt;
    where.lt = where.lt && where.lt < to ? where.lt : to;
  }
  return { where: Object.keys(where).length > 0 ? where : undefined, order };
}

/**
 * Interview rounds (T-305, D-037). Scheduling moves the candidate to Interview scheduled and
 * completing a round to Interview completed, forward only; every change of time or status
 * writes an `interview_changes` row, so a re-done round keeps its history.
 */
@Injectable()
export class InterviewsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: ListInterviewsQuery,
  ): Promise<InterviewPage> {
    const filters: Prisma.InterviewWhereInput[] = [
      interviewScope(caller),
      ACTIVE,
    ];
    const time = timeFilter(query, new Date());
    if (time.where) filters.push({ scheduledAt: time.where });
    if (query.status) filters.push({ status: query.status });
    if (query.submissionId) filters.push({ submissionId: query.submissionId });
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({
        submission: {
          OR: [
            { candidate: { name: contains } },
            { requirement: { title: contains } },
            { requirement: { client: { name: contains } } },
          ],
        },
      });
    }
    const where: Prisma.InterviewWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.interview.findMany({
        where,
        select: INTERVIEW_SELECT,
        orderBy: [{ scheduledAt: time.order }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.interview.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async findOne(caller: Caller, id: string): Promise<InterviewResponse> {
    return toResponse(await this.visible(caller, id));
  }

  /**
   * Schedules a round for a candidate in the caller's scope (404 otherwise; 400 when dropped).
   * The round defaults to the next one; a round that exists is a 409. A past time is allowed
   * (back-filling). In one transaction: the interview, its first change-log row and, forward
   * only, the move to Interview scheduled.
   */
  async create(
    caller: Caller,
    dto: CreateInterviewDto,
  ): Promise<InterviewResponse> {
    const submission = await this.prisma.submission.findFirst({
      where: {
        AND: [
          { id: dto.submissionId },
          submissionScope(caller),
          ACTIVE.submission as Prisma.SubmissionWhereInput,
        ],
      },
      select: { id: true, stage: true },
    });
    if (!submission) throw new NotFoundException(NO_SUBMISSION);
    if (submission.stage === 'DROPPED') throw new BadRequestException(DROPPED);
    const scheduledAt = new Date(dto.scheduledAt);

    const id = await this.prisma.$transaction(async (tx) => {
      // Row lock: two schedules at once would otherwise both read the same last round.
      await tx.$queryRaw`
        SELECT "id" FROM "submissions" WHERE "id" = ${submission.id} FOR UPDATE`;
      const last = await tx.interview.aggregate({
        where: { submissionId: submission.id },
        _max: { round: true },
      });
      const round = dto.round ?? nextRound(last._max.round);
      if (dto.round !== undefined) {
        const taken = await tx.interview.findFirst({
          where: { submissionId: submission.id, round },
          select: { id: true },
        });
        if (taken) throw new ConflictException(roundTaken(round));
      }
      const created = await tx.interview.create({
        data: {
          submissionId: submission.id,
          round,
          scheduledAt,
          location: dto.location,
          interviewerName: dto.interviewerName,
          notes: dto.notes,
          createdById: caller.id,
          changes: {
            create: {
              fromScheduledAt: null,
              toScheduledAt: scheduledAt,
              fromStatus: null,
              toStatus: 'SCHEDULED',
              changedById: caller.id,
            },
          },
        },
        select: { id: true },
      });
      await advanceStage(
        tx,
        submission.id,
        'INTERVIEW_SCHEDULED',
        caller.id,
        `Round ${round} scheduled`,
      );
      return created.id;
    });
    return this.findOne(caller, id);
  }

  /**
   * Reschedules, changes the status or edits the details. Moving a cancelled or no-show
   * interview to a new time re-opens it as scheduled (a re-done round). A completed interview
   * must be set back to scheduled before it can move to another time. A change of time or
   * status writes a log row; Scheduled and Completed advance the stage, forward only;
   * Cancelled and No show leave it.
   */
  async update(
    caller: Caller,
    id: string,
    dto: UpdateInterviewDto,
  ): Promise<InterviewResponse> {
    const current = await this.visible(caller, id);
    const scheduledAt = dto.scheduledAt
      ? new Date(dto.scheduledAt)
      : current.scheduledAt;
    const moved = scheduledAt.getTime() !== current.scheduledAt.getTime();
    let status = dto.status ?? current.status;
    if (moved && current.status === 'COMPLETED' && !dto.status) {
      throw new BadRequestException(COMPLETED_FIRST);
    }
    if (moved && !dto.status && current.status !== 'SCHEDULED') {
      status = 'SCHEDULED';
    }
    const statusChanged = status !== current.status;

    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.interview.updateMany({
        where: {
          id,
          scheduledAt: current.scheduledAt,
          status: current.status,
        },
        data: {
          scheduledAt,
          status,
          location: dto.location,
          interviewerName: dto.interviewerName,
          notes: dto.notes,
        },
      });
      if (count === 0) throw new ConflictException(CHANGED_MEANWHILE);
      if (!moved && !statusChanged) return;
      await tx.interviewChange.create({
        data: {
          interviewId: id,
          fromScheduledAt: current.scheduledAt,
          toScheduledAt: scheduledAt,
          fromStatus: current.status,
          toStatus: status,
          changedById: caller.id,
          note: dto.note ?? null,
        },
      });
      const stage = stageForStatus(status);
      if (stage) {
        await advanceStage(
          tx,
          current.submission.id,
          stage,
          caller.id,
          `Round ${current.round} ${
            status === 'COMPLETED' ? 'completed' : 'scheduled'
          }`,
        );
      }
    });
    return this.findOne(caller, id);
  }

  /** The change log of one interview, newest first, paginated. */
  async changes(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<InterviewChangePage> {
    await this.visible(caller, id);
    const where: Prisma.InterviewChangeWhereInput = { interviewId: id };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.interviewChange.findMany({
        where,
        select: {
          id: true,
          fromScheduledAt: true,
          toScheduledAt: true,
          fromStatus: true,
          toStatus: true,
          note: true,
          changedBy: PERSON,
          createdAt: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.interviewChange.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({
        ...row,
        fromScheduledAt: row.fromScheduledAt?.toISOString() ?? null,
        toScheduledAt: row.toScheduledAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** An interview of an active submission in the caller's scope, or 404. */
  private async visible(caller: Caller, id: string): Promise<InterviewRow> {
    const row = await this.prisma.interview.findFirst({
      where: { AND: [{ id }, interviewScope(caller), ACTIVE] },
      select: INTERVIEW_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return row;
  }
}
