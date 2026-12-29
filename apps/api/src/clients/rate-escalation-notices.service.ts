import { Injectable } from '@nestjs/common';
import { createNotifications } from '../common/create-notifications.js';
import { fromDbDate, indiaDay, sentenceDay } from '../common/date-only.js';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { renewalOpenWhere } from './agreement-expiry.js';
import { readyToPropose } from './client-rate-escalations.service.js';

/** Schedules read per round trip; the job walks every ready schedule, a page at a time. */
const PAGE = 100;

/** The sentence shown. It names the client and the day, never a rate (the rate stays behind the client sheet's role check). */
export function rateEscalationDueMessage(
  clientName: string,
  nextOn: string,
): string {
  return `A rate escalation for ${clientName} is ready to propose. It takes effect on ${sentenceDay(nextOn)}.`;
}

/** What makes a notice once per schedule and occurrence: a repeating schedule is told again for its next day. */
export function rateEscalationNoticeKey(id: string, nextOn: string): string {
  return `${id}:${nextOn}`;
}

/** The sentence of an agreement renewal notice: the client, the agreement and the expiry day. */
export function agreementRenewalDueMessage(
  clientName: string,
  title: string,
  expiresOn: string,
): string {
  return `The agreement "${title}" for ${clientName} expires on ${sentenceDay(expiresOn)} and needs renewing.`;
}

/** What makes an agreement notice once per agreement and expiry day: a renewal that moves the day is told again. */
export function agreementRenewalNoticeKey(
  id: string,
  expiresOn: string,
): string {
  return `agreement:${id}:${expiresOn}`;
}

/**
 * Raises the due-to-propose notice of rate escalation schedules (T-1121, F-175, D-641, follow-up of D-363).
 * `raiseDue(now)` is the whole job and takes the moment as an argument, so tests drive it with a fake clock;
 * `RateEscalationNoticeRunner` calls it. A schedule is ready when `readyToPropose` says so (its `proposeFrom` day
 * is reached and the client has no revision waiting), the one filter of the worklist and the dashboard alert.
 * The Owners and the client's Manager hear of it (an archived person never), once per schedule and occurrence:
 * the unique `(userId, documentKey)` with the key `<schedule id>:<next day>` and `skipDuplicates` make any number
 * of ticks, restarts or instances write one row. **The job creates no revision and changes no schedule**: a person
 * proposes, as before (D-363).
 */
@Injectable()
export class RateEscalationNoticesService {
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

  /**
   * Raises the renewal notice of agreements (T-1490, D-891): every agreement `renewalOpenWhere` finds in its agency's
   * `clients.contractAlertDays` window (the worklist and dashboard rule) tells the client's Manager and the agency's
   * Owners once per agreement and expiry day (`documentKey` `agreement:<id>:<expiry day>`, `skipDuplicates`). A renewal that
   * moves the expiry day gives a new key and is told again. Creates and changes nothing else. Returns notices written.
   */
  async raiseAgreementsDue(now: Date = new Date()): Promise<number> {
    const today = indiaDay(now);
    const ownersByAgency = await this.ownersByAgency();
    let written = 0;
    for (const [agencyId, ownerIds] of ownersByAgency) {
      const windowDays = await this.settings.get(
        'clients.contractAlertDays',
        agencyId,
      );
      let after: string | undefined;
      for (;;) {
        const due = await this.prisma.clientAgreement.findMany({
          where: {
            AND: [
              renewalOpenWhere(today, windowDays),
              { client: { agencyId } },
            ],
          },
          select: {
            id: true,
            title: true,
            expiresOn: true,
            client: {
              select: {
                name: true,
                manager: { select: { id: true, archivedAt: true } },
              },
            },
          },
          orderBy: { id: 'asc' },
          take: PAGE,
          ...(after ? { cursor: { id: after }, skip: 1 } : {}),
        });
        const rows = due.flatMap((agreement) => {
          if (!agreement.expiresOn) return [];
          const expiresOn = fromDbDate(agreement.expiresOn);
          const people = new Set(ownerIds);
          if (agreement.client.manager.archivedAt === null) {
            people.add(agreement.client.manager.id);
          }
          return [...people].map((userId) => ({
            userId,
            kind: 'AGREEMENT_RENEWAL_DUE' as const,
            documentKey: agreementRenewalNoticeKey(agreement.id, expiresOn),
            message: agreementRenewalDueMessage(
              agreement.client.name,
              agreement.title,
              expiresOn,
            ),
          }));
        });
        written += await createNotifications(this.prisma, rows, {
          skipDuplicates: true,
        });
        if (due.length < PAGE) break;
        after = due[due.length - 1]?.id;
      }
    }
    return written;
  }

  /** How many notices were written. */
  async raiseDue(now: Date = new Date()): Promise<number> {
    const today = indiaDay(now);
    // A notice never leaves its agency (T-822, D-600): each schedule tells the Owners of its own client's agency.
    const ownersByAgency = await this.ownersByAgency();
    let written = 0;
    let after: string | undefined;
    for (;;) {
      const ready = await this.prisma.clientRateEscalation.findMany({
        where: {
          AND: [readyToPropose(today), { client: { archivedAt: null } }],
        },
        select: {
          id: true,
          nextOn: true,
          client: {
            select: {
              id: true,
              name: true,
              agencyId: true,
              manager: { select: { id: true, archivedAt: true } },
            },
          },
        },
        orderBy: { id: 'asc' },
        take: PAGE,
        ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      });
      const rows = ready.flatMap((schedule) => {
        const nextOn = fromDbDate(schedule.nextOn);
        const people = new Set(
          ownersByAgency.get(schedule.client.agencyId) ?? [],
        );
        if (schedule.client.manager.archivedAt === null) {
          people.add(schedule.client.manager.id);
        }
        return [...people].map((userId) => ({
          userId,
          kind: 'RATE_ESCALATION_DUE' as const,
          clientId: schedule.client.id,
          documentKey: rateEscalationNoticeKey(schedule.id, nextOn),
          message: rateEscalationDueMessage(schedule.client.name, nextOn),
        }));
      });
      written += await createNotifications(this.prisma, rows, {
        skipDuplicates: true,
      });
      if (ready.length < PAGE) return written;
      after = ready[ready.length - 1]?.id;
    }
  }
}
