import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  PLATFORM_AGENCY_ID,
  SUBSCRIPTION_NOTICE_DAYS,
  type SubscriptionStatus,
} from '@fa/shared';
import type { SubscriptionNoticeKind } from '../generated/prisma/client.js';
import { createNotifications } from '../common/create-notifications.js';
import { indiaDay, sentenceDay } from '../common/date-only.js';
import { MailService } from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PlatformAccessSettingsService } from './platform-access-settings.service.js';
import { subscriptionNoticeMail } from './subscription-notice-mail.js';
import { addDays } from './subscription-rules.js';

/** How many subscriptions one tick looks at per group; the next tick takes the rest. */
const BATCH = 200;

/** How often one tick tries to mail an Owner; only the Owners whose mail failed are tried again. */
const MAIL_ATTEMPTS = 3;

/** Which expiry notice is due when `msLeft` of the period remain: the most urgent one only. */
export function expiringKind(
  msLeft: number,
): Extract<SubscriptionNoticeKind, 'EXPIRING_7' | 'EXPIRING_1'> | null {
  const [far, near] = SUBSCRIPTION_NOTICE_DAYS;
  if (msLeft <= 0) return null;
  if (msLeft <= addDays(new Date(0), near).getTime()) return 'EXPIRING_1';
  if (msLeft <= addDays(new Date(0), far).getTime()) return 'EXPIRING_7';
  return null;
}

/** The bell sentence of an expiry notice. It names the agency and the day only; `owner` says whether the reader may act on it. */
export function subscriptionNoticeMessage(
  kind: SubscriptionNoticeKind,
  trial: boolean,
  periodEnd: Date,
  owner: boolean,
): string {
  const what = trial ? 'trial' : 'plan';
  const day = sentenceDay(indiaDay(periodEnd));
  const ask = owner ? '' : ' Ask the Owner to choose a plan.';
  if (kind === 'LAPSED') {
    return `The ${what} of your agency ended on ${day}.${owner ? ' Choose a plan to keep the workspace open.' : ask}`;
  }
  const left = kind === 'EXPIRING_1' ? 'tomorrow' : 'in a week';
  return `The ${what} of your agency ends ${left}, on ${day}.${owner ? ' Choose a plan so the workspace stays fully available.' : ask}`;
}

/** What makes the bell notice once per period: kind and period end, so a new period is told again (D-833). */
export function subscriptionNoticeKey(
  kind: SubscriptionNoticeKind,
  periodEnd: Date,
): string {
  return `subscription:${kind}:${periodEnd.toISOString()}`;
}

/**
 * Expiry notices by mail (T-826, F-093, D-750): a week and a day before a trial or a cancelled plan ends, and once when
 * it has ended, to the agency's Owners. Each notice is sent once per period end: the `subscription_notices` row is
 * inserted first (unique on subscription, kind and period end) and only the run that inserted it sends. A notice no
 * Owner could be mailed is taken back, so the next tick tries again (mail may not be set up yet). Within a tick an Owner whose mail failed is tried up to three times, and the Owners already mailed are not mailed again. The platform agency is
 * never mailed. The bell (D-833) tells the Owners, Managers and Accounts of the agency once per kind and period end
 * (unique `(userId, documentKey)`), whether or not mail is set up. Run by `SubscriptionsRunner` after `processDue`.
 */
@Injectable()
export class SubscriptionNoticesService {
  private readonly logger = new Logger(SubscriptionNoticesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
    private readonly settings: PlatformAccessSettingsService,
  ) {}

  async sendDue(now: Date = new Date()): Promise<{ sent: number }> {
    let sent = 0;
    const soon = await this.prisma.agencySubscription.findMany({
      where: {
        agencyId: { not: PLATFORM_AGENCY_ID },
        OR: [{ status: 'TRIALING' }, { cancelAtPeriodEnd: true }],
        status: { in: ['TRIALING', 'ACTIVE'] },
        currentPeriodEnd: {
          gt: now,
          lte: addDays(now, SUBSCRIPTION_NOTICE_DAYS[0]),
        },
      },
      select: this.select,
      orderBy: { currentPeriodEnd: 'asc' },
      take: BATCH,
    });
    for (const row of soon) {
      const kind = expiringKind(row.currentPeriodEnd.getTime() - now.getTime());
      if (kind) sent += await this.notify(row, kind);
    }
    const lengths = await this.settings.lengths();
    const lapsed = await this.prisma.agencySubscription.findMany({
      where: {
        agencyId: { not: PLATFORM_AGENCY_ID },
        status: { in: ['EXPIRED', 'CANCELLED'] },
        currentPeriodEnd: {
          lte: now,
          gt: addDays(now, -(lengths.graceDays + lengths.restrictedDays)),
        },
      },
      select: this.select,
      orderBy: { currentPeriodEnd: 'desc' },
      take: BATCH,
    });
    for (const row of lapsed) {
      sent += await this.notify(row, 'LAPSED', lengths.graceDays);
    }
    return { sent };
  }

  private readonly select = {
    id: true,
    agencyId: true,
    status: true,
    currentPeriodEnd: true,
    agency: { select: { name: true } },
  } as const;

  private async notify(
    row: {
      id: string;
      agencyId: string;
      status: SubscriptionStatus;
      currentPeriodEnd: Date;
      agency: { name: string };
    },
    kind: SubscriptionNoticeKind,
    graceDays: number = 0,
  ): Promise<number> {
    const people = await this.prisma.user.findMany({
      where: {
        agencyId: row.agencyId,
        role: { in: ['BOSS', 'MANAGER', 'ACCOUNTS'] },
        archivedAt: null,
      },
      select: { id: true, role: true, name: true, email: true },
    });
    const trial = row.status === 'TRIALING' || row.status === 'EXPIRED';
    await createNotifications(
      this.prisma,
      people.map((p) => ({
        userId: p.id,
        kind:
          p.role === 'BOSS'
            ? ('SUBSCRIPTION_EXPIRY' as const)
            : ('SUBSCRIPTION_EXPIRY_INFO' as const),
        documentKey: subscriptionNoticeKey(kind, row.currentPeriodEnd),
        message: subscriptionNoticeMessage(
          kind,
          trial,
          row.currentPeriodEnd,
          p.role === 'BOSS',
        ),
      })),
      { skipDuplicates: true },
    );
    // Read before the claim: a missing setting must not leave a claim that no Owner is ever mailed for.
    const link = `${this.config.getOrThrow<string>('WEB_ORIGIN')}/subscription`;
    const claimed = await this.prisma.subscriptionNotice.createMany({
      data: [
        {
          subscriptionId: row.id,
          kind,
          periodEnd: row.currentPeriodEnd,
        },
      ],
      skipDuplicates: true,
    });
    if (claimed.count === 0) return 0;
    let pending = people.filter((p) => p.role === 'BOSS');
    const total = pending.length;
    for (
      let attempt = 1;
      attempt <= MAIL_ATTEMPTS && pending.length > 0;
      attempt += 1
    ) {
      const failed: typeof pending = [];
      for (const owner of pending) {
        try {
          await this.mail.send(
            subscriptionNoticeMail({
              kind,
              to: owner.email,
              ownerName: owner.name,
              agencyName: row.agency.name,
              periodEnd: row.currentPeriodEnd,
              trial,
              link,
              graceDays,
            }),
          );
        } catch (error) {
          failed.push(owner);
          this.logger.warn(
            `Subscription notice ${kind} for subscription ${row.id} was not sent (attempt ${attempt} of ${MAIL_ATTEMPTS}): ${error instanceof Error ? error.constructor.name : 'unknown error'}.`,
          );
        }
      }
      pending = failed;
    }
    const delivered = total - pending.length;
    if (delivered === 0) {
      await this.prisma.subscriptionNotice.deleteMany({
        where: {
          subscriptionId: row.id,
          kind,
          periodEnd: row.currentPeriodEnd,
        },
      });
    }
    return delivered > 0 ? 1 : 0;
  }
}
