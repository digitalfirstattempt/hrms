import { Injectable } from '@nestjs/common';
import { SLA_CLOCKS, type SlaClock, type SlaState } from '@fa/shared';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { interviewScope, submissionScope } from '../common/data-scope.js';
import {
  SUBMISSION_BRIEF_SELECT,
  submissionSearch,
} from '../common/live-submission.js';
import { pageArgs } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { interviewStart } from '../interviews/schedule-round.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ListSlaQuery } from './dto/list-sla.query.js';
import type { SlaCount, SlaPage, SlaRow } from './dto/sla.response.js';
import {
  HOUR_MS,
  feedbackWhere,
  slaTargets,
  stageClockWhere,
  type SlaTargets,
  type SlaWindow,
} from './sla-clock.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

const OWNER = { select: { id: true, name: true } } as const;

const SUBMISSION_SELECT = {
  id: true,
  owner: OWNER,
  candidate: SUBMISSION_BRIEF_SELECT.candidate,
  requirement: SUBMISSION_BRIEF_SELECT.requirement,
} satisfies Prisma.SubmissionSelect;

const INTERVIEW_SELECT = {
  id: true,
  round: true,
  scheduledAt: true,
  timeSet: true,
  submission: { select: SUBMISSION_SELECT },
} satisfies Prisma.InterviewSelect;

const STAGE_SELECT = {
  ...SUBMISSION_SELECT,
  // The clock started at the newest stage change: the submission is in this stage because of it.
  stageChanges: {
    select: { createdAt: true },
    orderBy: [{ createdAt: 'desc' }],
    take: 1,
  },
} satisfies Prisma.SubmissionSelect;

type SubmissionBrief = Prisma.SubmissionGetPayload<{
  select: typeof SUBMISSION_SELECT;
}>;

/**
 * Recruitment SLA tracker (T-889, F-156, D-198 to D-200). Reads the running clocks (interviews
 * waiting for feedback, submissions waiting for a shortlist or a joining) against the Owner's targets
 * and says which are breached. Nothing is stored: a clock is derived from interviews and stage
 * changes, so it can never disagree with them. Every read goes through `interviewScope` or
 * `submissionScope`.
 */
@Injectable()
export class SlaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AppSettingsService,
  ) {}

  async list(
    caller: Caller,
    query: ListSlaQuery,
    now: Date = new Date(),
  ): Promise<SlaPage> {
    const targets = await slaTargets(this.settings, caller.agencyId);
    const window: SlaWindow = query.state
      ? {
          state: query.state,
          cutoff: new Date(now.getTime() - targets[query.clock]),
        }
      : null;
    const search: Prisma.SubmissionWhereInput[] = [
      ...(query.clientId
        ? [{ requirement: { clientId: query.clientId } }]
        : []),
      ...(query.q ? [submissionSearch(query.q)] : []),
    ];

    const found = await this.prisma.$transaction(async (tx) => {
      const counts = await this.counts(tx, caller, targets, now);
      if (query.clock === 'FEEDBACK') {
        const where: Prisma.InterviewWhereInput = {
          AND: [
            interviewScope(caller),
            feedbackWhere(now, window),
            ...search.map((submission) => ({ submission })),
          ],
        };
        const [rows, total] = await Promise.all([
          tx.interview.findMany({
            where,
            select: INTERVIEW_SELECT,
            orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
            ...pageArgs(query),
          }),
          tx.interview.count({ where }),
        ]);
        return {
          counts,
          total,
          items: rows.map((row) =>
            this.row(
              'FEEDBACK',
              row.submission,
              interviewStart(row),
              targets,
              now,
              {
                interviewId: row.id,
                round: row.round,
                interviewAt: row.scheduledAt.toISOString(),
                timeSet: row.timeSet,
              },
            ),
          ),
        };
      }
      const where: Prisma.SubmissionWhereInput = {
        AND: [
          submissionScope(caller),
          stageClockWhere(query.clock, window),
          ...search,
        ],
      };
      const [rows, total] = await Promise.all([
        tx.submission.findMany({
          where,
          select: STAGE_SELECT,
          // The newest stage change is not sortable; the last update is the same moment for a stage move.
          orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
          ...pageArgs(query),
        }),
        tx.submission.count({ where }),
      ]);
      return {
        counts,
        total,
        items: rows.map((row) =>
          this.row(
            query.clock,
            row,
            row.stageChanges[0].createdAt,
            targets,
            now,
            {
              interviewId: null,
              round: null,
              interviewAt: null,
              timeSet: true,
            },
          ),
        ),
      };
    }, READ_TRANSACTION);

    return {
      items: found.items,
      total: found.total,
      page: query.page,
      pageSize: query.pageSize,
      counts: found.counts,
    };
  }

  private async counts(
    tx: Prisma.TransactionClient,
    caller: Caller,
    targets: SlaTargets,
    now: Date,
  ): Promise<SlaCount[]> {
    const cutoff = (clock: SlaClock): SlaWindow => ({
      state: 'BREACHED',
      cutoff: new Date(now.getTime() - targets[clock]),
    });
    const count = (clock: SlaClock, window: SlaWindow): Promise<number> =>
      clock === 'FEEDBACK'
        ? tx.interview.count({
            where: {
              AND: [interviewScope(caller), feedbackWhere(now, window)],
            },
          })
        : tx.submission.count({
            where: {
              AND: [submissionScope(caller), stageClockWhere(clock, window)],
            },
          });
    return Promise.all(
      SLA_CLOCKS.map(async (clock) => {
        const [running, breached] = await Promise.all([
          count(clock, null),
          count(clock, cutoff(clock)),
        ]);
        return {
          clock,
          running,
          breached,
          targetHours: Math.round(targets[clock] / HOUR_MS),
        };
      }),
    );
  }

  private row(
    clock: SlaClock,
    submission: SubmissionBrief,
    startedAt: Date,
    targets: SlaTargets,
    now: Date,
    ids: Pick<SlaRow, 'interviewId' | 'round' | 'interviewAt' | 'timeSet'>,
  ): SlaRow {
    const dueAt = new Date(startedAt.getTime() + targets[clock]);
    const state: SlaState = dueAt <= now ? 'BREACHED' : 'ON_TRACK';
    return {
      clock,
      submissionId: submission.id,
      ...ids,
      candidate: submission.candidate,
      requirement: {
        id: submission.requirement.id,
        code: submission.requirement.code,
        title: submission.requirement.title,
      },
      client: submission.requirement.client,
      owner: submission.owner,
      startedAt: startedAt.toISOString(),
      dueAt: dueAt.toISOString(),
      elapsedHours: Math.max(
        0,
        Math.floor((now.getTime() - startedAt.getTime()) / HOUR_MS),
      ),
      overdueHours:
        state === 'BREACHED'
          ? Math.floor((now.getTime() - dueAt.getTime()) / HOUR_MS)
          : 0,
      state,
    };
  }
}
