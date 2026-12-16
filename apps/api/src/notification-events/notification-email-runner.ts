import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { notificationKindHref, type NotificationKind } from '@fa/shared';
import {
  notificationEmailSubject,
  notificationEmailText,
} from '../common/create-notifications.js';
import {
  MAIL_NOT_SET_UP,
  MAIL_SEND_FAILED,
  MailSendError,
  MailService,
} from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** How often queued notification emails go out and unread notices are checked for a reminder. */
export const NOTIFICATION_EMAIL_TICK_MS = 60_000;

/** At most this many emails per tick; the rest wait for the next one. */
export const NOTIFICATION_EMAIL_BATCH = 50;

/** At most this many reminders are queued per rule and tick. */
export const NOTIFICATION_REMINDER_BATCH = 200;

const HOUR_MS = 60 * 60_000;

/** The vendor portal's Notices page, where every vendor notice is listed (T-2153, D-22153; its own page since T-2372). */
export const VENDOR_NOTICE_HREF = '/vendor/notices';

type Queued = {
  kind: NotificationKind;
  user: { email: string; archivedAt: Date | null } | null;
  vendorUser: {
    email: string;
    disabledAt: Date | null;
    vendor: { archivedAt: Date | null };
  } | null;
};

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown error';
}

/** Where a queued email goes and the page it links to, or why it is skipped: a staff member or a vendor main login. */
export function recipientOf(
  q: Queued,
): { email: string; href: string } | string {
  if (q.user) {
    if (q.user.archivedAt) return 'The person is archived.';
    return { email: q.user.email, href: notificationKindHref(q.kind) };
  }
  if (q.vendorUser) {
    if (q.vendorUser.vendor.archivedAt) return 'The vendor is archived.';
    if (q.vendorUser.disabledAt) return 'The vendor login is switched off.';
    return { email: q.vendorUser.email, href: VENDOR_NOTICE_HREF };
  }
  return 'The recipient no longer exists.';
}

/**
 * Sends notification emails after the transaction that queued them committed (T-2148, D-2148), and queues the
 * reminder of an unread bell notice once its kind's `reminderAfterHours` passed. `start()` is called from `main.ts`
 * only, so no test app sends mail by itself; specs call `tick()`. While SMTP is not set up every queued email is
 * marked SKIPPED and the bell notice is untouched. One API instance (D-020); a failed tick is logged and the next
 * one tries again. A vendor email (T-2153, D-22153: `vendorUserId` set) goes to the vendor's main login and links
 * to the portal. An unread vendor notice gets the same reminder under the same rule (T-2200, D-22200), to the main
 * login and never with the rule's CC (D-041).
 */
@Injectable()
export class NotificationEmailRunner implements OnModuleDestroy {
  private readonly logger = new Logger(NotificationEmailRunner.name);
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
  ) {}

  start(): void {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(
      () => void this.tick(),
      NOTIFICATION_EMAIL_TICK_MS,
    );
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** One run; never throws. Returns how many emails were settled (sent, skipped or failed). */
  async tick(now = new Date()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      try {
        await this.queueReminders(now);
      } catch (error) {
        // Reminders are a nicety: queued emails still go out when the rule list cannot be read.
        this.logger.error(`Notification reminders failed: ${errorName(error)}`);
      }
      return await this.sendPending();
    } catch (error) {
      this.logger.error(
        `Notification email tick failed: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
      return 0;
    } finally {
      this.running = false;
    }
  }

  /** Queues one reminder per unread notice (staff or vendor) older than its rule's hours, raised after the rule was saved. */
  private async queueReminders(now: Date): Promise<void> {
    const rules = await this.prisma.notificationEventSetting.findMany({
      where: { reminderAfterHours: { not: null }, inApp: true, email: true },
      select: {
        agencyId: true,
        kind: true,
        ccEmails: true,
        reminderAfterHours: true,
        updatedAt: true,
      },
    });
    for (const rule of rules) {
      try {
        await this.queueRuleReminders(rule, now);
      } catch (error) {
        // One rule's failure must not skip the other rules.
        this.logger.error(
          `Notification reminders for ${rule.kind} failed: ${errorName(error)}`,
        );
      }
    }
  }

  private async queueRuleReminders(
    rule: {
      agencyId: string;
      kind: NotificationKind;
      ccEmails: string[];
      reminderAfterHours: number | null;
      updatedAt: Date;
    },
    now: Date,
  ): Promise<void> {
    const hours = rule.reminderAfterHours ?? 0;
    const createdAt = {
      gte: rule.updatedAt,
      lte: new Date(now.getTime() - hours * HOUR_MS),
    };
    await this.queueVendorReminders(rule, createdAt, now);
    const due = await this.prisma.notification.findMany({
      where: {
        kind: rule.kind,
        readAt: null,
        hidden: false,
        remindedAt: null,
        createdAt,
        user: { agencyId: rule.agencyId, archivedAt: null },
      },
      select: { id: true, userId: true, message: true },
      orderBy: { createdAt: 'asc' },
      take: NOTIFICATION_REMINDER_BATCH,
    });
    if (due.length === 0) return;
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.notification.updateManyAndReturn({
        where: { id: { in: due.map((n) => n.id) }, remindedAt: null },
        data: { remindedAt: now },
        select: { id: true },
      });
      const ids = new Set(claimed.map((c) => c.id));
      await tx.notificationEmail.createMany({
        data: due
          .filter((n) => ids.has(n.id))
          .map((n) => ({
            agencyId: rule.agencyId,
            userId: n.userId,
            kind: rule.kind,
            notificationId: n.id,
            reminder: true,
            subject: notificationEmailSubject(rule.kind, true),
            text: notificationEmailText(n.message, rule.ccEmails),
            cc: rule.ccEmails,
          })),
      });
    });
  }

  /**
   * The vendor side of `queueReminders` (T-2200, D-22200): one reminder per unread, shown vendor notice of the rule's
   * kind, to the vendor's main login while it is on and the vendor not archived. No CC: the rule's CC is internal
   * (D-041); the text is the notice's own sentence.
   */
  private async queueVendorReminders(
    rule: { agencyId: string; kind: NotificationKind },
    createdAt: { gte: Date; lte: Date },
    now: Date,
  ): Promise<void> {
    const due = await this.prisma.vendorNotification.findMany({
      where: {
        kind: rule.kind,
        readAt: null,
        hidden: false,
        remindedAt: null,
        createdAt,
        vendor: { agencyId: rule.agencyId, archivedAt: null },
      },
      select: {
        id: true,
        message: true,
        vendor: {
          select: {
            logins: {
              where: { isMain: true, disabledAt: null },
              select: { id: true },
              take: 1,
            },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
      take: NOTIFICATION_REMINDER_BATCH,
    });
    if (due.length === 0) return;
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.vendorNotification.updateManyAndReturn({
        where: { id: { in: due.map((n) => n.id) }, remindedAt: null },
        data: { remindedAt: now },
        select: { id: true },
      });
      const ids = new Set(claimed.map((c) => c.id));
      const data = due.flatMap((n) => {
        const login = n.vendor.logins[0];
        if (!ids.has(n.id) || !login) return [];
        return [
          {
            agencyId: rule.agencyId,
            vendorUserId: login.id,
            kind: rule.kind,
            notificationId: n.id,
            reminder: true,
            subject: notificationEmailSubject(rule.kind, true),
            text: n.message,
            cc: [],
          },
        ];
      });
      if (data.length > 0) await tx.notificationEmail.createMany({ data });
    });
  }

  private async sendPending(): Promise<number> {
    const queued = await this.prisma.notificationEmail.findMany({
      where: { status: 'PENDING' },
      select: {
        id: true,
        updatedAt: true,
        kind: true,
        subject: true,
        text: true,
        cc: true,
        user: { select: { email: true, archivedAt: true } },
        vendorUser: {
          select: {
            email: true,
            disabledAt: true,
            vendor: { select: { archivedAt: true } },
          },
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: NOTIFICATION_EMAIL_BATCH,
    });
    if (queued.length === 0) return 0;
    if (!this.mail.isSetUp()) {
      const { count } = await this.prisma.notificationEmail.updateMany({
        where: { id: { in: queued.map((q) => q.id) }, status: 'PENDING' },
        data: { status: 'SKIPPED', error: MAIL_NOT_SET_UP },
      });
      return count;
    }
    const origin = this.config
      .getOrThrow<string>('WEB_ORIGIN')
      .replace(/\/$/, '');
    let settled = 0;
    for (const q of queued) {
      try {
        // Claim the row first: only the instance whose guarded update still matches the `updatedAt` it read goes on,
        // so two API instances never send the same email. A crash after the claim leaves it PENDING for the next tick.
        const claim = await this.prisma.notificationEmail.updateMany({
          where: { id: q.id, status: 'PENDING', updatedAt: q.updatedAt },
          data: { updatedAt: new Date() },
        });
        if (claim.count === 0) continue;
        const to = recipientOf(q);
        if (typeof to !== 'object') {
          await this.settle(q.id, 'SKIPPED', to);
          settled += 1;
          continue;
        }
        let sent = false;
        try {
          await this.mail.send({
            to: to.email,
            cc: q.cc,
            subject: q.subject,
            text: `${q.text}\n\nOpen it in the app: ${origin}${to.href}`,
          });
          sent = true;
        } catch (error) {
          if (!(error instanceof MailSendError)) throw error;
          // The Owner reads the log (GET /notification-events/emails): the relay's reason stays in the server log (T-2398a).
          this.logger.warn(
            `Notification email ${q.id} failed: ${error.message}`,
          );
          await this.settle(q.id, 'FAILED', MAIL_SEND_FAILED);
          settled += 1;
        }
        if (sent) {
          await this.settle(q.id, 'SENT', null);
          settled += 1;
        }
      } catch (error) {
        // One row's unexpected error must not stop the batch; the row stays PENDING and is tried on the next tick.
        this.logger.error(
          `Notification email ${q.id} not settled: ${errorName(error)}`,
        );
      }
    }
    return settled;
  }

  private async settle(
    id: string,
    status: 'SENT' | 'SKIPPED' | 'FAILED',
    error: string | null,
  ): Promise<void> {
    await this.prisma.notificationEmail.updateMany({
      where: { id, status: 'PENDING' },
      data: { status, error, sentAt: status === 'SENT' ? new Date() : null },
    });
  }
}
