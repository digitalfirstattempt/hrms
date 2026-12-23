import { Injectable } from '@nestjs/common';
import {
  isTeamLead,
  RESCHEDULE_SIDE_LABEL,
  type RescheduleSide,
  type Role,
} from '@fa/shared';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { indiaDay, indiaDayRange } from '../common/date-only.js';
import { pendingInterviewWhere } from '../common/interview-outcome.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { putOnJob } from '../common/vendor-row-lead.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { createNotifications } from '../common/create-notifications.js';

type Caller = Pick<SessionUser, 'id' | 'agencyId'> & { role: Role };

const MINUTE_MS = 60 * 1000;

/** Most reminders one check writes; the soonest come first and the rest follow at the next check. */
const MAX_PER_CHECK = 50;

const KOLKATA_CLOCK = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  hour: 'numeric',
  minute: '2-digit',
});

/** The reminder sentence, with the start time in Asia/Kolkata (D-104). */
export function reminderMessage(
  startsAt: Date,
  candidate: string,
  job: string,
  client: string,
  round: number,
): string {
  return `Interview at ${KOLKATA_CLOCK.format(startsAt)}: ${candidate} for ${job} (${client}), round ${round}.`;
}

const KOLKATA_STAMP = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});

/** How many days back a missed next-day follow-up is still raised (the person was away). */
export const FOLLOW_UP_LOOKBACK_DAYS = 3;

/** The follow-up sentence for a rescheduled interview: who asked, the new time and the reason. */
export function followUpMessage(
  side: RescheduleSide,
  newTime: Date,
  candidate: string,
  job: string,
  client: string,
  reason: string | null,
): string {
  const why = reason ? ` Reason: ${reason}` : '';
  return `${RESCHEDULE_SIDE_LABEL[side]}: ${candidate} for ${job} (${client}), now ${KOLKATA_STAMP.format(newTime)}.${why}`;
}

/**
 * The submissions a person is reminded about: their own and, for a Team Lead, their direct reports', a vendor's candidate
 * only when the Team Lead is put on the job (T-2486a, D-22486a).
 */
function remindedRows(caller: Caller): Prisma.SubmissionWhereInput[] {
  const rows: Prisma.SubmissionWhereInput[] = [{ ownerId: caller.id }];
  if (isTeamLead(caller.role)) {
    rows.push({
      AND: [
        { owner: { reportsToId: caller.id, archivedAt: null } },
        {
          OR: [
            { candidate: { vendorId: null } },
            { requirement: putOnJob(caller.id) },
          ],
        },
      ],
    });
  }
  return rows;
}

/**
 * The rescheduled interviews to follow up the next day (T-1751, Excel FLOW-033): still scheduled
 * for a future time, moved before today (India) and no more than `FOLLOW_UP_LOOKBACK_DAYS`
 * days ago, on a submission the caller owns or whose owner reports to the caller (Team Lead).
 */
export function followUpInterviews(
  caller: Caller,
  now: Date,
): Prisma.InterviewWhereInput {
  const today = indiaDayRange(indiaDay(now)).gte;
  const since = new Date(
    today.getTime() - FOLLOW_UP_LOOKBACK_DAYS * 24 * 3600 * 1000,
  );
  const owners = remindedRows(caller);
  return {
    status: 'SCHEDULED',
    scheduledAt: { gt: now },
    changes: {
      some: {
        rescheduleSide: { not: null },
        createdAt: { gte: since, lt: today },
      },
    },
    submission: {
      AND: [LIVE_SUBMISSION, { stage: { not: 'DROPPED' } }, { OR: owners }],
    },
  };
}

/** The sentence for an interview whose date passed with no result recorded (T-2332, FLOW-033). */
export function pendingOutcomeMessage(
  scheduledAt: Date,
  candidate: string,
  job: string,
  client: string,
): string {
  return `Result pending: ${candidate} for ${job} (${client}) was interviewed on ${KOLKATA_STAMP.format(scheduledAt)}. Record the result, a no show or a new time.`;
}

/**
 * The interviews to remind about the next day (T-2332, Excel FLOW-033, D-22332): Pending
 * (`pendingInterviewWhere`) with a date before today (India), no more than `FOLLOW_UP_LOOKBACK_DAYS` days
 * back, on a submission the caller owns or whose owner reports to the caller (Team Lead). A
 * result, a new time, a no show or a cancel takes it out of this list.
 */
export function pendingOutcomeInterviews(
  caller: Caller,
  now: Date,
): Prisma.InterviewWhereInput {
  const today = indiaDayRange(indiaDay(now)).gte;
  const since = new Date(
    today.getTime() - FOLLOW_UP_LOOKBACK_DAYS * 24 * 3600 * 1000,
  );
  const owners = remindedRows(caller);
  return {
    AND: [
      pendingInterviewWhere(now),
      { scheduledAt: { gte: since, lt: today } },
      { submission: { AND: [LIVE_SUBMISSION, { OR: owners }] } },
    ],
  };
}

/**
 * The interviews whose reminder is due for `caller` (T-770, D-104): scheduled, starting within
 * `leadMinutes` (the Owner's setting `interviews.reminderLeadMinutes`, T-789), candidate on the board and not dropped, and the caller owns the submission or is the
 * Team Lead of whoever does.
 */
export function dueInterviews(
  caller: Caller,
  now: Date,
  leadMinutes: number,
): Prisma.InterviewWhereInput {
  const owners = remindedRows(caller);
  return {
    status: 'SCHEDULED',
    // A day-only interview has no start time to remind before (T-2157, D-22157a).
    timeSet: true,
    scheduledAt: {
      gt: now,
      lte: new Date(now.getTime() + leadMinutes * MINUTE_MS),
    },
    submission: {
      AND: [LIVE_SUBMISSION, { stage: { not: 'DROPPED' } }, { OR: owners }],
    },
  };
}

/**
 * Raises interview reminders (T-770, D-104). Time has no write to hang a notification on and the
 * API has no scheduler, so the recipient's own bell check (`NotificationsService`) calls `raiseFor`
 * first. The unique index on `(userId, interviewId, kind)` makes it once per interview and person.
 */
@Injectable()
export class InterviewRemindersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AppSettingsService,
  ) {}

  async raiseFor(caller: Caller): Promise<void> {
    const leadMinutes = await this.settings.get(
      'interviews.reminderLeadMinutes',
      caller.agencyId,
    );
    const interviews = await this.prisma.interview.findMany({
      where: dueInterviews(caller, new Date(), leadMinutes),
      select: {
        id: true,
        round: true,
        scheduledAt: true,
        submission: {
          select: {
            candidate: { select: { name: true } },
            requirement: {
              select: { title: true, client: { select: { name: true } } },
            },
          },
        },
      },
      orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
      take: MAX_PER_CHECK,
    });
    if (interviews.length > 0) {
      await this.raiseDue(caller, interviews);
    }
    await this.raiseFollowUps(caller);
    await this.raisePendingOutcome(caller);
  }

  private async raiseDue(
    caller: Caller,
    interviews: {
      id: string;
      round: number;
      scheduledAt: Date;
      submission: {
        candidate: { name: string };
        requirement: { title: string; client: { name: string } };
      };
    }[],
  ): Promise<void> {
    await createNotifications(
      this.prisma,
      interviews.map((interview) => ({
        userId: caller.id,
        kind: 'INTERVIEW_REMINDER' as const,
        interviewId: interview.id,
        message: reminderMessage(
          interview.scheduledAt,
          interview.submission.candidate.name,
          interview.submission.requirement.title,
          interview.submission.requirement.client.name,
          interview.round,
        ),
      })),
      { skipDuplicates: true },
    );
  }

  /** The next-day reminder for rescheduled interviews; once per interview and person (unique index). */
  private async raiseFollowUps(caller: Caller): Promise<void> {
    const now = new Date();
    const interviews = await this.prisma.interview.findMany({
      where: followUpInterviews(caller, now),
      select: {
        id: true,
        scheduledAt: true,
        submission: {
          select: {
            candidate: { select: { name: true } },
            requirement: {
              select: { title: true, client: { select: { name: true } } },
            },
          },
        },
        changes: {
          where: { rescheduleSide: { not: null } },
          select: { rescheduleSide: true, note: true },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 1,
        },
      },
      orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
      take: MAX_PER_CHECK,
    });
    const rows = interviews.flatMap((interview) => {
      const last = interview.changes[0];
      if (!last?.rescheduleSide) return [];
      return [
        {
          userId: caller.id,
          kind: 'INTERVIEW_RESCHEDULE_FOLLOW_UP' as const,
          interviewId: interview.id,
          message: followUpMessage(
            last.rescheduleSide,
            interview.scheduledAt,
            interview.submission.candidate.name,
            interview.submission.requirement.title,
            interview.submission.requirement.client.name,
            last.note,
          ),
        },
      ];
    });
    if (rows.length === 0) return;
    await createNotifications(this.prisma, rows, { skipDuplicates: true });
  }

  /** The next-day reminder for an interview with no result; once per interview and person (unique index). */
  private async raisePendingOutcome(caller: Caller): Promise<void> {
    const interviews = await this.prisma.interview.findMany({
      where: pendingOutcomeInterviews(caller, new Date()),
      select: {
        id: true,
        scheduledAt: true,
        submission: {
          select: {
            candidate: { select: { name: true } },
            requirement: {
              select: { title: true, client: { select: { name: true } } },
            },
          },
        },
      },
      orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
      take: MAX_PER_CHECK,
    });
    if (interviews.length === 0) return;
    await createNotifications(
      this.prisma,
      interviews.map((interview) => ({
        userId: caller.id,
        kind: 'INTERVIEW_PENDING_OUTCOME' as const,
        interviewId: interview.id,
        message: pendingOutcomeMessage(
          interview.scheduledAt,
          interview.submission.candidate.name,
          interview.submission.requirement.title,
          interview.submission.requirement.client.name,
        ),
      })),
      { skipDuplicates: true },
    );
  }
}
