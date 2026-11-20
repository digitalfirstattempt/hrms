import { Injectable } from '@nestjs/common';
import {
  REPLACEMENT_ALERT_DAYS,
  REPLACEMENT_CASE_READ_ROLES,
  VENDOR_LIABILITY_DECIDE_ROLES,
  replacementAlertLevel,
  type Role,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { createNotifications } from '../common/create-notifications.js';
import { createVendorNotifications } from '../common/create-vendor-notifications.js';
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

/** Cases one page of a person's check reads; the next page follows in the same run. */
const PAGE = 50;
/** People read per page when the job walks the staff. */
const USER_PAGE = 100;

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
 * The vendor's sentence for one level (T-2153, D-22153; T-2200, D-22200): its own candidate and, when the job was shared
 * with the vendor in its portal, the job's title. Never the client or a person (D-041).
 */
export function vendorReplacementMessage(
  candidate: string,
  job: string | null,
  level: number,
): string {
  const who = job
    ? `A replacement for ${candidate}, who left the ${job} placement`
    : `A replacement for ${candidate}, who left a placement`;
  if (level === 0) return `${who}, is due today or overdue.`;
  if (level === 1) return `${who}, is due in 1 day.`;
  return `${who}, is due in 3 days or less.`;
}

/** The one alert a missed deadline gives the people who decide a vendor liability (T-1700, FLOW-044). */
export function replacementOverdueMessage(
  candidate: string,
  client: string,
): string {
  return `Replacement for ${candidate} at ${client} missed its deadline. Decide whether the vendor owes a liability on the payout.`;
}

/**
 * Raises replacement deadline reminders (T-1650, FLOW-043, D-1181) at 3 days, 1 day and the due day (and after it), to
 * the people who can see the dropped placement (its joining scope). Since T-1719 the hourly
 * `ReplacementNoticeRunner` calls `raiseDue()`, so a notice is written with nobody signed in; the bell no longer
 * does it. The key `replacement:<case id>:<level>` is unique per person (`skipDuplicates`), so each level is told once,
 * however often, or on how many API instances, the job runs. Since T-2153 (D-22153) the vendor of the dropped
 * candidate gets the same levels in its portal (`raiseVendors`) as its own kind `VENDOR_REPLACEMENT_DEADLINE`, so its
 * email follows a rule of its own, off until the Owner sets it, never the staff `REPLACEMENT_DEADLINE` rule.
 */
@Injectable()
export class ReplacementNoticesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Tells everyone who may read replacement cases about the cases at a reminder level. When no case is open inside the
   * window it reads no staff at all. Returns notices written.
   */
  async raiseDue(now: Date = new Date()): Promise<number> {
    const today = indiaDay(now);
    const reach = toDbDate(addDays(today, Math.max(...REPLACEMENT_ALERT_DAYS)));
    const anyDue = await this.prisma.replacementCase.findFirst({
      where: { status: 'OPEN', deadlineOn: { lte: reach } },
      select: { id: true },
    });
    if (!anyDue) return 0;
    let written = await this.raiseVendors(now);
    let after: string | undefined;
    for (;;) {
      const people = await this.prisma.user.findMany({
        where: {
          archivedAt: null,
          role: { in: [...REPLACEMENT_CASE_READ_ROLES] },
        },
        select: { id: true, role: true, agencyId: true },
        orderBy: { id: 'asc' },
        take: USER_PAGE,
        ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      });
      for (const person of people) {
        written += await this.raiseFor(person, now);
      }
      if (people.length < USER_PAGE) break;
      after = people[people.length - 1]?.id;
    }
    return written;
  }

  /**
   * The vendor's own reminders (T-2153, FLOW-043, D-22153): every open case at a level whose dropped placement is a
   * candidate the vendor submitted gets one `VENDOR_REPLACEMENT_DEADLINE` portal notice per level (and its email by the
   * agency's rule for that kind), keyed
   * `replacement:<case id>:<level>` like the staff one. The sentence names the candidate the vendor entered and the job's
   * title only when the job is shared with that vendor (assigned to it, or published to vendors and not held back from it,
   * `sharedJobs`), the title it already sees in its portal (T-2200, D-22200); never the client or a person (D-041). `vendorIds` narrows the sweep to
   * those vendors (a spec over its own). Returns notices written.
   */
  async raiseVendors(
    now: Date = new Date(),
    vendorIds?: readonly string[],
  ): Promise<number> {
    const today = indiaDay(now);
    const lastLevel = Math.max(...REPLACEMENT_ALERT_DAYS);
    let written = 0;
    let after: string | undefined;
    for (;;) {
      const rows = await this.prisma.replacementCase.findMany({
        where: {
          status: 'OPEN',
          deadlineOn: { lte: toDbDate(addDays(today, lastLevel)) },
          originalJoining: {
            submission: {
              AND: [
                LIVE_SUBMISSION,
                {
                  candidate: {
                    vendorId: vendorIds
                      ? { in: [...vendorIds] }
                      : { not: null },
                  },
                },
              ],
            },
          },
        },
        select: {
          id: true,
          deadlineOn: true,
          originalJoining: {
            select: {
              submission: {
                select: {
                  candidate: { select: { name: true, vendorId: true } },
                  requirement: {
                    select: {
                      id: true,
                      title: true,
                      publishedToVendors: true,
                    },
                  },
                },
              },
            },
          },
        },
        orderBy: { id: 'asc' },
        take: PAGE,
        ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      });
      const shared = await this.sharedJobs(
        rows.map((row) => row.originalJoining.submission),
      );
      const notices = rows.flatMap((row) => {
        const level = replacementAlertLevel(
          replacementDaysLeft(fromDbDate(row.deadlineOn), today),
        );
        const { candidate, requirement } = row.originalJoining.submission;
        if (level === null || !candidate.vendorId) return [];
        const job = shared.has(`${candidate.vendorId}:${requirement.id}`)
          ? requirement.title
          : null;
        return [
          {
            vendorId: candidate.vendorId,
            kind: 'VENDOR_REPLACEMENT_DEADLINE' as const,
            documentKey: `replacement:${row.id}:${level}`,
            message: vendorReplacementMessage(candidate.name, job, level),
          },
        ];
      });
      written += await createVendorNotifications(this.prisma, notices);
      if (rows.length < PAGE) break;
      after = rows[rows.length - 1]?.id;
    }
    return written;
  }

  /**
   * The `vendorId:requirementId` pairs, of one page, whose job the vendor sees in its portal: assigned to it by name
   * (D-051), or published to vendors and not held back from it by the portal's override rule (`visibleTo`, D-361): this
   * vendor's own override first (show now / hold), then the job-wide one. Two bounded reads, at most one row per pair and
   * one job-wide override per job (the override's unique keys).
   */
  private async sharedJobs(
    pairs: readonly {
      candidate: { vendorId: string | null };
      requirement: { id: string; publishedToVendors: boolean };
    }[],
  ): Promise<Set<string>> {
    const ask = pairs.flatMap(({ candidate, requirement }) =>
      candidate.vendorId
        ? [
            {
              vendorId: candidate.vendorId,
              requirementId: requirement.id,
              published: requirement.publishedToVendors,
            },
          ]
        : [],
    );
    if (ask.length === 0) return new Set();
    const published = ask.filter((pair) => pair.published);
    const publishedJobs = [...new Set(published.map((p) => p.requirementId))];
    const [assigned, overrides] = await Promise.all([
      this.prisma.vendorRequirement.findMany({
        where: {
          OR: ask.map(({ vendorId, requirementId }) => ({
            vendorId,
            requirementId,
          })),
        },
        select: { vendorId: true, requirementId: true },
        take: ask.length,
      }),
      published.length === 0
        ? Promise.resolve([])
        : this.prisma.vendorVisibilityOverride.findMany({
            where: {
              OR: [
                ...published.map(({ vendorId, requirementId }) => ({
                  vendorId,
                  requirementId,
                })),
                { vendorId: null, requirementId: { in: publishedJobs } },
              ],
            },
            select: { vendorId: true, requirementId: true, mode: true },
            take: published.length + publishedJobs.length,
          }),
    ]);
    const mode = new Map(
      overrides.map((o) => [`${o.vendorId ?? ''}:${o.requirementId}`, o.mode]),
    );
    const shown = new Set(
      assigned.map((r) => `${r.vendorId}:${r.requirementId}`),
    );
    for (const { vendorId, requirementId } of published) {
      const decided =
        mode.get(`${vendorId}:${requirementId}`) ??
        mode.get(`:${requirementId}`);
      if (decided !== 'HOLD') shown.add(`${vendorId}:${requirementId}`);
    }
    return shown;
  }

  /** One person's reminders, every page of their open cases at a level. Returns notices written. */
  async raiseFor(caller: Caller, now: Date = new Date()): Promise<number> {
    if (!(REPLACEMENT_CASE_READ_ROLES as readonly Role[]).includes(caller.role))
      return 0;
    const today = indiaDay(now);
    const lastLevel = Math.max(...REPLACEMENT_ALERT_DAYS);
    // A missed deadline also alerts the Owner and the Manager once (T-1700, FLOW-044): they approve a vendor liability.
    const decides = (VENDOR_LIABILITY_DECIDE_ROLES as readonly Role[]).includes(
      caller.role,
    );
    let written = 0;
    let after: string | undefined;
    for (;;) {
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
                  requirement: {
                    select: { client: { select: { name: true } } },
                  },
                },
              },
            },
          },
        },
        orderBy: [{ deadlineOn: 'asc' }, { id: 'asc' }],
        take: PAGE,
        ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      });
      const notices = rows.flatMap((row) => {
        const daysLeft = replacementDaysLeft(fromDbDate(row.deadlineOn), today);
        const level = replacementAlertLevel(daysLeft);
        if (level === null) return [];
        const { candidate, requirement } = row.originalJoining.submission;
        const reminder = {
          userId: caller.id,
          kind: 'REPLACEMENT_DEADLINE' as const,
          documentKey: `replacement:${row.id}:${level}`,
          message: replacementMessage(
            candidate.name,
            requirement.client.name,
            level,
          ),
        };
        if (!decides || daysLeft >= 0) return [reminder];
        return [
          reminder,
          {
            userId: caller.id,
            kind: 'REPLACEMENT_OVERDUE' as const,
            documentKey: `replacement-overdue:${row.id}`,
            message: replacementOverdueMessage(
              candidate.name,
              requirement.client.name,
            ),
          },
        ];
      });
      written += await createNotifications(this.prisma, notices, {
        skipDuplicates: true,
      });
      if (rows.length < PAGE) break;
      after = rows[rows.length - 1]?.id;
    }
    return written;
  }
}
