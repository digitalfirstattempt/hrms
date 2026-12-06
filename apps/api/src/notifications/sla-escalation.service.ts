import { Injectable } from '@nestjs/common';
import {
  SLA_CLOCKS,
  SLA_CLOCK_LABEL,
  SLA_ESCALATION_MULTIPLE,
  canReadSla,
  isOwner,
  isManager,
  type Role,
  type SlaClock,
} from '@fa/shared';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { createNotifications } from '../common/create-notifications.js';
import { interviewScope, submissionScope } from '../common/data-scope.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  interviewStart,
  interviewStartWhere,
} from '../interviews/schedule-round.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  feedbackWhere,
  sinceLabel,
  slaTargets,
  stageClockWhere,
} from '../sla/sla-clock.js';

type Caller = Pick<SessionUser, 'id' | 'agencyId'> & { role: Role };

/** Most notices one check writes per clock; the most overdue come first and the rest follow at the next check. */
const MAX_PER_CLOCK = 50;
/** A person's bell is polled often; their breaches are looked for at most once in this time. */
const CHECK_EVERY_MS = 60 * 1000;
/** A breach older than this past its notice threshold is not announced: it is backlog, and the tracker shows it. */
const NOTICE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const SCAN_PAGE = 100;
/** Pages of already-told breaches skipped over before a check gives up for now. */
const MAX_SCAN_PAGES = 5;

type Breach = {
  subjectId: string;
  startedAt: Date;
  /** What the notice says the clock is about. */
  subject: string;
};

const BRIEF_SELECT = {
  candidate: { select: { name: true } },
  requirement: {
    select: { title: true, client: { select: { name: true } } },
  },
} as const;

type Brief = Prisma.SubmissionGetPayload<{ select: typeof BRIEF_SELECT }>;

function subjectOf(brief: Brief, round: number | null): string {
  const base = `${brief.candidate.name} for ${brief.requirement.title} (${brief.requirement.client.name})`;
  return round === null ? base : `${base}, round ${round}`;
}

export function slaNoticeMessage(
  clock: SlaClock,
  level: 1 | 2,
  overdueMs: number,
  subject: string,
): string {
  const lead = level === 2 ? 'Escalated: ' : '';
  return `${lead}${SLA_CLOCK_LABEL[clock]} SLA breached, ${sinceLabel(overdueMs)} over: ${subject}.`;
}

/**
 * Raises SLA breach notices (T-889, D-199). Like interview reminders the API has no scheduler, so the
 * recipient's own bell check calls `raiseFor` first. A Recruiter and a Team Lead hear of a clock past
 * its target (level 1); a Manager and the Owner hear when it is past `SLA_ESCALATION_MULTIPLE` times the
 * target (level 2). Each reads only what its role's data scope shows. The unique index on
 * `(userId, slaKey)` makes it once per clock start and level.
 */
@Injectable()
export class SlaEscalationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AppSettingsService,
  ) {}

  /** When each person was last checked, so a polling bell costs one lookup, not a scan. Lost on restart, which only means one extra scan. */
  private readonly checkedAt = new Map<string, number>();

  async raiseFor(caller: Caller, now: Date = new Date()): Promise<void> {
    if (!canReadSla(caller.role)) return;
    const last = this.checkedAt.get(caller.id);
    if (last !== undefined && now.getTime() - last < CHECK_EVERY_MS) return;
    // Set before the first await so two polls at once run one check; a failed check clears it, so the next poll retries.
    this.checkedAt.set(caller.id, now.getTime());
    try {
      await this.raise(caller, now);
    } catch (error) {
      this.checkedAt.delete(caller.id);
      throw error;
    }
  }

  private async raise(caller: Caller, now: Date): Promise<void> {
    const level = isOwner(caller.role) || isManager(caller.role) ? 2 : 1;
    const targets = await slaTargets(this.settings, caller.agencyId);
    for (const clock of SLA_CLOCKS) {
      const overdueAfter =
        targets[clock] * (level === 2 ? SLA_ESCALATION_MULTIPLE : 1);
      const cutoff = new Date(now.getTime() - overdueAfter);
      const floor = new Date(cutoff.getTime() - NOTICE_WINDOW_MS);
      const fresh = await this.freshBreaches(
        caller,
        clock,
        level,
        now,
        cutoff,
        floor,
      );
      await createNotifications(
        this.prisma,
        fresh.map((breach) => ({
          userId: caller.id,
          kind: 'SLA_BREACHED' as const,
          slaKey: this.key(level, clock, breach),
          message: slaNoticeMessage(
            clock,
            level,
            now.getTime() - breach.startedAt.getTime() - targets[clock],
            breach.subject,
          ),
        })),
        { skipDuplicates: true },
      );
    }
  }

  private key(level: 1 | 2, clock: SlaClock, breach: Breach): string {
    return `${level}:${clock}:${breach.subjectId}:${breach.startedAt.toISOString()}`;
  }

  /** The most overdue breaches the caller sees that they have no notice for yet, a page at a time. */
  private async freshBreaches(
    caller: Caller,
    clock: SlaClock,
    level: 1 | 2,
    now: Date,
    cutoff: Date,
    floor: Date,
  ): Promise<Breach[]> {
    const fresh: Breach[] = [];
    for (let page = 0; page < MAX_SCAN_PAGES; page += 1) {
      const batch = await this.breaches(
        caller,
        clock,
        now,
        cutoff,
        floor,
        page * SCAN_PAGE,
      );
      if (batch.length === 0) break;
      const told = await this.prisma.notification.findMany({
        where: {
          userId: caller.id,
          slaKey: { in: batch.map((b) => this.key(level, clock, b)) },
        },
        select: { slaKey: true },
      });
      const toldKeys = new Set(told.map((n) => n.slaKey));
      for (const breach of batch) {
        if (!toldKeys.has(this.key(level, clock, breach))) fresh.push(breach);
      }
      if (fresh.length >= MAX_PER_CLOCK || batch.length < SCAN_PAGE) break;
    }
    return fresh.slice(0, MAX_PER_CLOCK);
  }

  private async breaches(
    caller: Caller,
    clock: SlaClock,
    now: Date,
    cutoff: Date,
    floor: Date,
    skip: number,
  ): Promise<Breach[]> {
    const window = { state: 'BREACHED', cutoff } as const;
    if (clock === 'FEEDBACK') {
      const rows = await this.prisma.interview.findMany({
        where: {
          AND: [
            interviewScope(caller),
            feedbackWhere(now, window),
            interviewStartWhere({ gte: floor }),
          ],
        },
        select: {
          id: true,
          round: true,
          scheduledAt: true,
          timeSet: true,
          submission: { select: BRIEF_SELECT },
        },
        orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
        skip,
        take: SCAN_PAGE,
      });
      return rows.map((row) => ({
        subjectId: row.id,
        startedAt: interviewStart(row),
        subject: subjectOf(row.submission, row.round),
      }));
    }
    const rows = await this.prisma.submission.findMany({
      where: {
        AND: [
          submissionScope(caller),
          stageClockWhere(clock, window),
          { stageChanges: { some: { createdAt: { gte: floor } } } },
        ],
      },
      select: {
        id: true,
        ...BRIEF_SELECT,
        stageChanges: {
          select: { createdAt: true },
          orderBy: [{ createdAt: 'desc' }],
          take: 1,
        },
      },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      skip,
      take: SCAN_PAGE,
    });
    return rows.map((row) => ({
      subjectId: row.id,
      startedAt: row.stageChanges[0].createdAt,
      subject: subjectOf(row, null),
    }));
  }
}
