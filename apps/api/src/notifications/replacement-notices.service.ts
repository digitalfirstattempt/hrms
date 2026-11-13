import { Injectable } from '@nestjs/common';
import {
  REPLACEMENT_ALERT_DAYS,
  REPLACEMENT_CASE_READ_ROLES,
  replacementAlertLevel,
  type Role,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { createNotifications } from '../common/create-notifications.js';
import { joiningScope } from '../common/data-scope.js';
import {
  addDays,
  fromDbDate,
  indiaDay,
  toDbDate,
} from '../common/date-only.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { replacementDaysLeft } from '../replacement-cases/replacement-window.js';

type Caller = Pick<SessionUser, 'id' | 'agencyId'> & { role: Role };

/** Most notices one check writes; the rest follow at the next check. */
const MAX_PER_CHECK = 50;
/** A person's bell is polled often; their cases are looked at most once in this time. */
const CHECK_EVERY_MS = 60 * 1000;

/** The sentence shown for one reminder level. */
export function replacementMessage(
  candidate: string,
  client: string,
  level: number,
): string {
  const who = `Replacement for ${candidate} at ${client}`;
  if (level === 0) return `${who} is due today or overdue.`;
  if (level === 1) return `${who} is due in 1 day.`;
  return `${who} is due in 3 days or less.`;
}

/**
 * Raises replacement deadline reminders (T-1650, FLOW-043, D-1181) at 3 days, 1 day and the due day (and after it), to
 * the people who can see the dropped placement (its joining scope). Like the vendor document notices it runs when the
 * recipient's own bell is checked. The key `replacement:<case id>:<level>` is unique per person, so each level is told
 * once. Email stays manual (not built here); vendor alerts are a follow-up.
 */
@Injectable()
export class ReplacementNoticesService {
  constructor(private readonly prisma: PrismaService) {}

  private readonly checkedAt = new Map<string, number>();

  async raiseFor(caller: Caller, now: Date = new Date()): Promise<void> {
    if (!(REPLACEMENT_CASE_READ_ROLES as readonly Role[]).includes(caller.role))
      return;
    const last = this.checkedAt.get(caller.id);
    if (last !== undefined && now.getTime() - last < CHECK_EVERY_MS) return;
    this.checkedAt.set(caller.id, now.getTime());
    const today = indiaDay(now);
    const lastLevel = Math.max(...REPLACEMENT_ALERT_DAYS);
    const rows = await this.prisma.replacementCase.findMany({
      where: {
        status: 'OPEN',
        deadlineOn: { lte: toDbDate(addDays(today, lastLevel)) },
        originalJoining: {
          AND: [joiningScope(caller), { submission: LIVE_SUBMISSION }],
        },
      },
      select: {
        id: true,
        deadlineOn: true,
        originalJoining: {
          select: {
            submission: {
              select: {
                candidate: { select: { name: true } },
                requirement: { select: { client: { select: { name: true } } } },
              },
            },
          },
        },
      },
      orderBy: [{ deadlineOn: 'asc' }, { id: 'asc' }],
      take: MAX_PER_CHECK,
    });
    const notices = rows.flatMap((row) => {
      const level = replacementAlertLevel(
        replacementDaysLeft(fromDbDate(row.deadlineOn), today),
      );
      if (level === null) return [];
      const { candidate, requirement } = row.originalJoining.submission;
      return [
        {
          userId: caller.id,
          kind: 'REPLACEMENT_DEADLINE' as const,
          documentKey: `replacement:${row.id}:${level}`,
          message: replacementMessage(
            candidate.name,
            requirement.client.name,
            level,
          ),
        },
      ];
    });
    await createNotifications(this.prisma, notices, { skipDuplicates: true });
  }
}
