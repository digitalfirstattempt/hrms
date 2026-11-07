import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  PLATFORM_AGENCY_ID,
  SUBSCRIPTION_NOTICE_DAYS,
  type SubscriptionStatus,
} from '@fa/shared';
import type { SubscriptionNoticeKind } from '../generated/prisma/client.js';
import { MailService } from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PlatformAccessSettingsService } from './platform-access-settings.service.js';
import { subscriptionNoticeMail } from './subscription-notice-mail.js';
import { addDays } from './subscription-rules.js';

/** How many subscriptions one tick looks at per group; the next tick takes the rest. */
const BATCH = 200;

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

/**
 * Expiry notices by mail (T-826, F-093, D-750): a week and a day before a trial or a cancelled plan ends, and once when
 * it has ended, to the agency's Owners. Each notice is sent once per period end: the `subscription_notices` row is
 * inserted first (unique on subscription, kind and period end) and only the run that inserted it sends. A notice no
 * Owner could be mailed is taken back, so the next tick tries again (mail may not be set up yet). The platform agency is
 * never mailed. Run by `SubscriptionsRunner` after `processDue`.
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
    const lengths = await this.settings.lengths(now.getTime());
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
    const owners = await this.prisma.user.findMany({
      where: { agencyId: row.agencyId, role: 'BOSS', archivedAt: null },
      select: { name: true, email: true },
    });
    const link = `${this.config.getOrThrow<string>('WEB_ORIGIN')}/subscription`;
    let delivered = 0;
    for (const owner of owners) {
      try {
        await this.mail.send(
          subscriptionNoticeMail({
            kind,
            to: owner.email,
            ownerName: owner.name,
            agencyName: row.agency.name,
            periodEnd: row.currentPeriodEnd,
            trial: row.status === 'TRIALING' || row.status === 'EXPIRED',
            link,
            graceDays,
          }),
        );
        delivered += 1;
      } catch (error) {
        this.logger.warn(
          `Subscription notice ${kind} for subscription ${row.id} was not sent: ${error instanceof Error ? error.constructor.name : 'unknown error'}.`,
        );
      }
    }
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
