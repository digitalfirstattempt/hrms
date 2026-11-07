import { Injectable } from '@nestjs/common';
import { isTeamLead, type Role } from '@fa/shared';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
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
  const owners: Prisma.SubmissionWhereInput[] = [{ ownerId: caller.id }];
  if (isTeamLead(caller.role)) {
    owners.push({ owner: { reportsToId: caller.id, archivedAt: null } });
  }
  return {
    status: 'SCHEDULED',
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
    if (interviews.length === 0) return;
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
}
