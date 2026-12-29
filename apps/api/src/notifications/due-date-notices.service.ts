import { Injectable } from '@nestjs/common';
import { TASK_KIND_LABEL, VENDOR_PAYOUT_READ_ROLES } from '@fa/shared';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import { contractAlertWhere } from '../clients/contract-expiry.js';
import {
  ONBOARDING_PERSON,
  onboardingOwnerOf,
} from '../clients/onboarding-owner.js';
import { createNotifications } from '../common/create-notifications.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import {
  addDays,
  fromDbDate,
  indiaDay,
  sentenceDay,
  toDbDate,
} from '../common/date-only.js';
import {
  lastDayInsideReplacementPeriod,
  replacementOverWhere,
} from '../common/replacement-period.js';
import { meetingTimeLabel } from '../meetings/meetings.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { payoutOwnDay } from '../vendor-payouts/payout-earnings.js';
import { vendorPayoutCode } from '../vendor-payouts/payout-liability.js';
import type { Prisma } from '../generated/prisma/client.js';

/** Records read per round trip; each sweep walks every match, a page at a time. */
const PAGE = 100;

/** A deployment that ends within this many days is told (T-2451, D-22451, assumed default, Owner may revise). */
export const DEPLOYMENT_END_LEAD_DAYS = 7;
/** A meeting that starts within this many minutes is told once per start time. */
export const MEETING_LEAD_MINUTES = 60;
/** A task is called overdue for this many days after its day only, so the first run never floods a long-forgotten list. */
export const TASK_OVERDUE_LOOKBACK_DAYS = 7;
/**
 * A replacement period is told as ended when its stored end day is at most this many days ago (T-2435a, D-22435a, assumed
 * default, Owner may revise): the first run after a deploy tells the last week only, never every period that ever ended,
 * and an API that was down for less than a week still tells each one.
 */
export const REPLACEMENT_ENDED_LOOKBACK_DAYS = 7;

type Person = { id: string; archivedAt: Date | null } | null | undefined;

/**
 * The people one notice goes to: each named person who is still active, else every active Owner of the agency, so
 * a record with nobody to tell still reaches the Owner (an Owner is copied on the rest, T-2450, D-22450).
 */
export function noticeRecipients(
  ownerIds: readonly string[],
  ...people: Person[]
): string[] {
  const ids = new Set<string>();
  for (const p of people) if (p && !p.archivedAt) ids.add(p.id);
  return ids.size > 0 ? [...ids] : [...ownerIds];
}

/** `<kind>:<record id>:<what makes it new>`, the `documentKey` that keeps a notice once per record and date. */
export function dueNoticeKey(kind: string, id: string, moment: string): string {
  return `${kind}:${id}:${moment}`;
}

export function contractEndingMessage(client: string, day: string): string {
  return `The contract with ${client} ends on ${sentenceDay(day)}.`;
}

export function depositExpiryMessage(
  client: string,
  title: string,
  day: string,
): string {
  return `The deposit "${title}" of ${client} expires on ${sentenceDay(day)}.`;
}

export function deploymentEndingMessage(
  person: string,
  client: string,
  day: string,
): string {
  return `${person}'s deployment at ${client} ends on ${sentenceDay(day)}.`;
}

export function taskDueMessage(
  kind: keyof typeof TASK_KIND_LABEL,
  title: string,
  day: string,
  today: string,
): string {
  const label = TASK_KIND_LABEL[kind];
  return day === today
    ? `${label} due today: ${title}`
    : `${label} due tomorrow: ${title}`;
}

export function taskOverdueMessage(
  kind: keyof typeof TASK_KIND_LABEL,
  title: string,
  day: string,
): string {
  return `${TASK_KIND_LABEL[kind]} overdue since ${sentenceDay(day)}: ${title}`;
}

export function joiningUpcomingMessage(
  candidate: string,
  client: string,
  day: string,
  today: string,
): string {
  const when = day === today ? 'today' : 'tomorrow';
  return `${candidate} is due to join ${client} ${when}. Confirm the joining.`;
}

export function meetingSoonMessage(title: string, startsAt: Date): string {
  return `${title} starts at ${meetingTimeLabel(startsAt)}`;
}

/** The one key of a placement's period-ended notice: no date, so it is told once per placement and person (T-2435a). */
export function replacementEndedKey(joiningId: string): string {
  return `replacement-ended:${joiningId}`;
}

/**
 * The sentence of a replacement period that is over (T-2435a). It names no amount and no client, as the vendor's Manager
 * may not manage the client. `payableFrom` is the payout's own day (`payoutOwnDay`): named only while it is still ahead.
 */
export function replacementEndedMessage(
  candidate: string,
  payout: { code: number; vendor: string; needsClientPaid: boolean },
  endsOn: string,
  payableFrom: string,
  today: string,
): string {
  const when =
    payableFrom > today
      ? `eligible for payment from ${sentenceDay(payableFrom)}`
      : 'now eligible for payment';
  const client = payout.needsClientPaid ? ', once the client has paid' : '';
  return `The replacement period of ${candidate} ended on ${sentenceDay(lastDayInsideReplacementPeriod(endsOn))}. Payout ${vendorPayoutCode(payout.code)} to ${payout.vendor} is ${when}${client}.`;
}

/**
 * The date-driven notices that had no writer (T-2451, CH-13, D-22451): a client contract that ends, a client deposit
 * that expires, a deployment that ends, a task or follow-up that is due or overdue, a joining that is due and a
 * meeting about to start. `raiseDue(now)` is the whole job and takes the moment, so tests drive it with a fake clock;
 * `ReplacementNoticeRunner` calls it every hour, each sweep in its own try. Every notice is keyed to its record and
 * date (`documentKey`, unique with the person, written with `skipDuplicates`), so any number of ticks, restarts or
 * instances write one row, and a record whose date moves is told again for the new date. The job changes nothing but
 * notices. The lead for contracts and deposits is the Owner's `clients.contractAlertDays` (the same window as the
 * dashboard alert); the others are the constants above.
 */
@Injectable()
export class DueDateNoticesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AppSettingsService,
  ) {}

  /** Active Owners grouped by agency: a notice never leaves its agency (T-822, D-600). */
  private async ownersByAgency(): Promise<Map<string, string[]>> {
    const owners = await this.prisma.user.findMany({
      where: { role: 'BOSS', archivedAt: null },
      select: { id: true, agencyId: true },
    });
    const byAgency = new Map<string, string[]>();
    for (const o of owners) {
      byAgency.set(o.agencyId, [...(byAgency.get(o.agencyId) ?? []), o.id]);
    }
    return byAgency;
  }

  private write(rows: Prisma.NotificationCreateManyInput[]): Promise<number> {
    return createNotifications(this.prisma, rows, { skipDuplicates: true });
  }

  /** How many notices were written, over every sweep. A sweep that throws stops the job; the runner retries next tick. */
  async raiseDue(now: Date = new Date()): Promise<number> {
    const owners = await this.ownersByAgency();
    return (
      (await this.raiseContractsEnding(now, owners)) +
      (await this.raiseDepositsExpiring(now, owners)) +
      (await this.raiseDeploymentsEnding(now, owners)) +
      (await this.raiseTasksDue(now)) +
      (await this.raiseJoiningsUpcoming(now, owners)) +
      (await this.raiseMeetingsSoon(now)) +
      (await this.raiseReplacementPeriodsEnded(now, owners))
    );
  }

  /** The client's Manager, else the Owners, once per client and end day, from the day the end is inside the alert window. */
  async raiseContractsEnding(
    now: Date,
    owners: Map<string, string[]>,
  ): Promise<number> {
    const today = indiaDay(now);
    let written = 0;
    for (const [agencyId, ownerIds] of owners) {
      const windowDays = await this.settings.get(
        'clients.contractAlertDays',
        agencyId,
      );
      let after: string | undefined;
      for (;;) {
        const due = await this.prisma.client.findMany({
          where: { AND: [contractAlertWhere(today, windowDays), { agencyId }] },
          select: {
            id: true,
            name: true,
            contractEndsOn: true,
            manager: { select: { id: true, archivedAt: true } },
          },
          orderBy: { id: 'asc' },
          take: PAGE,
          ...(after ? { cursor: { id: after }, skip: 1 } : {}),
        });
        written += await this.write(
          due.flatMap((client) => {
            if (!client.contractEndsOn) return [];
            const day = fromDbDate(client.contractEndsOn);
            return noticeRecipients(ownerIds, client.manager).map((userId) => ({
              userId,
              kind: 'CLIENT_CONTRACT_ENDING' as const,
              clientId: client.id,
              documentKey: dueNoticeKey('contract-end', client.id, day),
              message: contractEndingMessage(client.name, day),
            }));
          }),
        );
        if (due.length < PAGE) break;
        after = due[due.length - 1]?.id;
      }
    }
    return written;
  }

  /** The person who opened an open deposit and the client's Manager, once per deposit and expiry day, inside the alert window. */
  async raiseDepositsExpiring(
    now: Date,
    owners: Map<string, string[]>,
  ): Promise<number> {
    const today = indiaDay(now);
    let written = 0;
    for (const [agencyId, ownerIds] of owners) {
      const windowDays = await this.settings.get(
        'clients.contractAlertDays',
        agencyId,
      );
      let after: string | undefined;
      for (;;) {
        const due = await this.prisma.clientDeposit.findMany({
          where: {
            status: 'OPEN',
            expiresOn: {
              gte: toDbDate(today),
              lte: toDbDate(addDays(today, windowDays)),
            },
            client: { agencyId, archivedAt: null },
          },
          select: {
            id: true,
            title: true,
            expiresOn: true,
            clientId: true,
            client: {
              select: {
                name: true,
                manager: { select: { id: true, archivedAt: true } },
              },
            },
            openedBy: { select: { id: true, archivedAt: true } },
          },
          orderBy: { id: 'asc' },
          take: PAGE,
          ...(after ? { cursor: { id: after }, skip: 1 } : {}),
        });
        written += await this.write(
          due.flatMap((deposit) => {
            if (!deposit.expiresOn) return [];
            const day = fromDbDate(deposit.expiresOn);
            return noticeRecipients(
              ownerIds,
              deposit.openedBy,
              deposit.client.manager,
            ).map((userId) => ({
              userId,
              kind: 'CLIENT_DEPOSIT_EXPIRY' as const,
              clientId: deposit.clientId,
              documentKey: dueNoticeKey('deposit-expiry', deposit.id, day),
              message: depositExpiryMessage(
                deposit.client.name,
                deposit.title,
                day,
              ),
            }));
          }),
        );
        if (due.length < PAGE) break;
        after = due[due.length - 1]?.id;
      }
    }
    return written;
  }

  /** The client's Manager and the person who set the deployment up, once per deployment and end day, a week ahead. */
  async raiseDeploymentsEnding(
    now: Date,
    owners: Map<string, string[]>,
  ): Promise<number> {
    const today = indiaDay(now);
    let written = 0;
    for (const [agencyId, ownerIds] of owners) {
      let after: string | undefined;
      for (;;) {
        const due = await this.prisma.employeeDeployment.findMany({
          where: {
            status: { in: ['ACTIVE', 'ON_HOLD'] },
            endsOn: {
              gte: toDbDate(today),
              lte: toDbDate(addDays(today, DEPLOYMENT_END_LEAD_DAYS)),
            },
            client: { agencyId, archivedAt: null },
          },
          select: {
            id: true,
            endsOn: true,
            clientId: true,
            user: { select: { name: true } },
            client: {
              select: {
                name: true,
                manager: { select: { id: true, archivedAt: true } },
              },
            },
            createdBy: { select: { id: true, archivedAt: true } },
          },
          orderBy: { id: 'asc' },
          take: PAGE,
          ...(after ? { cursor: { id: after }, skip: 1 } : {}),
        });
        written += await this.write(
          due.flatMap((deployment) => {
            if (!deployment.endsOn) return [];
            const day = fromDbDate(deployment.endsOn);
            return noticeRecipients(
              ownerIds,
              deployment.client.manager,
              deployment.createdBy,
            ).map((userId) => ({
              userId,
              kind: 'DEPLOYMENT_ENDING' as const,
              clientId: deployment.clientId,
              documentKey: dueNoticeKey('deployment-end', deployment.id, day),
              message: deploymentEndingMessage(
                deployment.user.name,
                deployment.client.name,
                day,
              ),
            }));
          }),
        );
        if (due.length < PAGE) break;
        after = due[due.length - 1]?.id;
      }
    }
    return written;
  }

  /**
   * The assignee of a task or follow-up that is not done, once on the day it is due or the day before (`TASK_DUE`) and
   * once when it is past (`TASK_OVERDUE`, up to a week late), each keyed to the task and its day.
   */
  async raiseTasksDue(now: Date): Promise<number> {
    const today = indiaDay(now);
    let written = 0;
    let after: string | undefined;
    for (;;) {
      const tasks = await this.prisma.task.findMany({
        where: {
          archivedAt: null,
          status: { not: 'DONE' },
          assignee: { archivedAt: null },
          dueDate: {
            gte: toDbDate(addDays(today, -TASK_OVERDUE_LOOKBACK_DAYS)),
            lte: toDbDate(addDays(today, 1)),
          },
        },
        select: {
          id: true,
          kind: true,
          title: true,
          dueDate: true,
          assigneeId: true,
        },
        orderBy: { id: 'asc' },
        take: PAGE,
        ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      });
      written += await this.write(
        tasks.flatMap((task) => {
          if (!task.dueDate) return [];
          const day = fromDbDate(task.dueDate);
          const upcoming = day >= today;
          return [
            {
              userId: task.assigneeId,
              kind: upcoming
                ? ('TASK_DUE' as const)
                : ('TASK_OVERDUE' as const),
              taskId: task.id,
              documentKey: dueNoticeKey(
                upcoming ? 'task-due' : 'task-overdue',
                task.id,
                day,
              ),
              message: upcoming
                ? taskDueMessage(task.kind, task.title, day, today)
                : taskOverdueMessage(task.kind, task.title, day),
            },
          ];
        }),
      );
      if (tasks.length < PAGE) break;
      after = tasks[tasks.length - 1]?.id;
    }
    return written;
  }

  /**
   * The recruiter who owns a candidate, the client's Manager and the onboarding owner, once per joining and joining
   * day, today or tomorrow, while the candidate is still Selected (a joined or dropped candidate needs no reminder).
   */
  async raiseJoiningsUpcoming(
    now: Date,
    owners: Map<string, string[]>,
  ): Promise<number> {
    const today = indiaDay(now);
    let written = 0;
    for (const [agencyId, ownerIds] of owners) {
      let after: string | undefined;
      for (;;) {
        const due = await this.prisma.joining.findMany({
          where: {
            joiningDate: {
              gte: toDbDate(today),
              lte: toDbDate(addDays(today, 1)),
            },
            droppedOn: null,
            submission: {
              AND: [
                LIVE_SUBMISSION,
                { stage: 'SELECTED' },
                { requirement: { client: { agencyId, archivedAt: null } } },
              ],
            },
          },
          select: {
            id: true,
            joiningDate: true,
            submission: {
              select: {
                owner: { select: { id: true, archivedAt: true } },
                candidate: { select: { name: true } },
                requirement: {
                  select: {
                    client: {
                      select: {
                        name: true,
                        managerId: true,
                        manager: { select: { id: true, archivedAt: true } },
                        onboardingOwner: { select: ONBOARDING_PERSON },
                        agency: {
                          select: {
                            onboardingOwner: { select: ONBOARDING_PERSON },
                          },
                        },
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
        written += await this.write(
          due.flatMap((joining) => {
            const { owner, candidate, requirement } = joining.submission;
            const { client } = requirement;
            const day = fromDbDate(joining.joiningDate);
            const onboardingId = onboardingOwnerOf(
              client.managerId,
              client.onboardingOwner,
              client.agency.onboardingOwner,
            );
            return noticeRecipients(
              ownerIds,
              owner,
              client.manager,
              onboardingId === client.managerId
                ? null
                : { id: onboardingId, archivedAt: null },
            ).map((userId) => ({
              userId,
              kind: 'JOINING_UPCOMING' as const,
              documentKey: dueNoticeKey('joining-due', joining.id, day),
              message: joiningUpcomingMessage(
                candidate.name,
                client.name,
                day,
                today,
              ),
            }));
          }),
        );
        if (due.length < PAGE) break;
        after = due[due.length - 1]?.id;
      }
    }
    return written;
  }

  /**
   * Everyone invited to a meeting that starts within the hour, and its organiser, once per meeting and start time (a
   * meeting that moves is told again). The hourly tick reaches a meeting up to an hour ahead, not to the minute.
   */
  async raiseMeetingsSoon(now: Date): Promise<number> {
    let written = 0;
    let after: string | undefined;
    for (;;) {
      const meetings = await this.prisma.meeting.findMany({
        where: {
          archivedAt: null,
          startsAt: {
            gte: now,
            lt: new Date(now.getTime() + MEETING_LEAD_MINUTES * 60_000),
          },
        },
        select: {
          id: true,
          title: true,
          startsAt: true,
          organizer: { select: { id: true, archivedAt: true } },
          attendees: {
            select: { user: { select: { id: true, archivedAt: true } } },
          },
        },
        orderBy: { id: 'asc' },
        take: PAGE,
        ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      });
      written += await this.write(
        meetings.flatMap((meeting) => {
          const people = new Map(
            [meeting.organizer, ...meeting.attendees.map((a) => a.user)]
              .filter((p) => !p.archivedAt)
              .map((p) => [p.id, p]),
          );
          return [...people.keys()].map((userId) => ({
            userId,
            kind: 'MEETING_SOON' as const,
            meetingId: meeting.id,
            documentKey: dueNoticeKey(
              'meeting-soon',
              meeting.id,
              meeting.startsAt.toISOString(),
            ),
            message: meetingSoonMessage(meeting.title, meeting.startsAt),
          }));
        }),
      );
      if (meetings.length < PAGE) break;
      after = meetings[meetings.length - 1]?.id;
    }
    return written;
  }

  /**
   * The agency's Accounts and the vendor's Manager, once per placement, when the replacement period its vendor payout
   * was raised under is over (T-2435a, CH-07, D-22435a): from the day after the end day (`replacementOverWhere`, D-22439)
   * and for `REPLACEMENT_ENDED_LOOKBACK_DAYS`. The Owner gets the default copy (D-22450). Only a payout nothing else keeps
   * back is told: unpaid, not on hold, with money left to pay, and no drop inside the period and no liability on it.
   */
  async raiseReplacementPeriodsEnded(
    now: Date,
    owners: Map<string, string[]>,
  ): Promise<number> {
    const today = indiaDay(now);
    let written = 0;
    for (const [agencyId, ownerIds] of owners) {
      let accounts: { id: string; archivedAt: Date | null }[] | undefined;
      let after: string | undefined;
      for (;;) {
        const ended = await this.prisma.vendorPayout.findMany({
          where: {
            status: 'DUE',
            heldAt: null,
            replacementEndsOn: {
              gte: toDbDate(addDays(today, -REPLACEMENT_ENDED_LOOKBACK_DAYS)),
              ...replacementOverWhere(toDbDate(today)),
            },
            droppedInPeriodOn: null,
            liabilities: { none: { status: { not: 'REJECTED' } } },
            vendor: { agencyId },
          },
          select: {
            id: true,
            code: true,
            joiningId: true,
            amountPaise: true,
            adjustmentPaise: true,
            paidPaise: true,
            dueOn: true,
            seatEligibleOn: true,
            replacementEndsOn: true,
            needsClientPaid: true,
            vendor: {
              select: {
                name: true,
                owner: { select: { id: true, role: true, archivedAt: true } },
              },
            },
            joining: {
              select: {
                submission: {
                  select: { candidate: { select: { name: true } } },
                },
              },
            },
          },
          orderBy: { id: 'asc' },
          take: PAGE,
          ...(after ? { cursor: { id: after }, skip: 1 } : {}),
        });
        if (ended.length > 0) {
          accounts ??= await this.prisma.user.findMany({
            where: { agencyId, role: 'ACCOUNTS', archivedAt: null },
            select: { id: true, archivedAt: true },
          });
        }
        const told = accounts ?? [];
        written += await this.write(
          ended.flatMap((payout) => {
            const owed = payout.amountPaise + payout.adjustmentPaise;
            if (!payout.replacementEndsOn || owed <= payout.paidPaise)
              return [];
            const endsOn = fromDbDate(payout.replacementEndsOn);
            const { owner } = payout.vendor;
            // Only a role that opens vendor payouts is told of one (`vendorPayoutScope`).
            const manager = VENDOR_PAYOUT_READ_ROLES.some(
              (r) => r === owner.role,
            )
              ? owner
              : null;
            const message = replacementEndedMessage(
              payout.joining.submission.candidate.name,
              {
                code: payout.code,
                vendor: payout.vendor.name,
                needsClientPaid: payout.needsClientPaid,
              },
              endsOn,
              payoutOwnDay({
                dueOn: fromDbDate(payout.dueOn),
                seatEligibleOn: fromDbDate(payout.seatEligibleOn),
                replacementEndsOn: endsOn,
              }),
              today,
            );
            return noticeRecipients(ownerIds, ...told, manager).map(
              (userId) => ({
                userId,
                kind: 'REPLACEMENT_PERIOD_ENDED' as const,
                documentKey: replacementEndedKey(payout.joiningId),
                message,
              }),
            );
          }),
        );
        if (ended.length < PAGE) break;
        after = ended[ended.length - 1]?.id;
      }
    }
    return written;
  }
}
