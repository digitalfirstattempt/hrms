import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { notificationKindHref } from '@fa/shared';
import {
  notificationEmailSubject,
  notificationEmailText,
} from '../common/create-notifications.js';
import {
  MAIL_NOT_SET_UP,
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

/**
 * Sends notification emails after the transaction that queued them committed (T-2148, D-2148), and queues the
 * reminder of an unread bell notice once its kind's `reminderAfterHours` passed. `start()` is called from `main.ts`
 * only, so no test app sends mail by itself; specs call `tick()`. While SMTP is not set up every queued email is
 * marked SKIPPED and the bell notice is untouched. One API instance (D-020); a failed tick is logged and the next
 * one tries again.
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
      await this.queueReminders(now);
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

  /** Queues one reminder per unread notice older than its rule's hours, raised after the rule was saved. */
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
      const hours = rule.reminderAfterHours ?? 0;
      const due = await this.prisma.notification.findMany({
        where: {
          kind: rule.kind,
          readAt: null,
          hidden: false,
          remindedAt: null,
          createdAt: {
            gte: rule.updatedAt,
            lte: new Date(now.getTime() - hours * HOUR_MS),
          },
          user: { agencyId: rule.agencyId, archivedAt: null },
        },
        select: { id: true, userId: true, message: true },
        orderBy: { createdAt: 'asc' },
        take: NOTIFICATION_REMINDER_BATCH,
      });
      if (due.length === 0) continue;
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
  }

  private async sendPending(): Promise<number> {
    const queued = await this.prisma.notificationEmail.findMany({
      where: { status: 'PENDING' },
      select: {
        id: true,
        kind: true,
        subject: true,
        text: true,
        cc: true,
        user: { select: { email: true, archivedAt: true } },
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
    for (const q of queued) {
      if (q.user.archivedAt) {
        await this.settle(q.id, 'SKIPPED', 'The person is archived.');
        continue;
      }
      try {
        await this.mail.send({
          to: q.user.email,
          cc: q.cc,
          subject: q.subject,
          text: `${q.text}\n\nOpen it in the app: ${origin}${notificationKindHref(q.kind)}`,
        });
        await this.settle(q.id, 'SENT', null);
      } catch (error) {
        if (!(error instanceof MailSendError)) throw error;
        await this.settle(q.id, 'FAILED', error.message);
      }
    }
    return queued.length;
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
