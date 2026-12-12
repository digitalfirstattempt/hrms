import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { slaClockOfKey } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
import { pageArgs } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { InterviewRemindersService } from './interview-reminders.service.js';
import { SlaEscalationService } from './sla-escalation.service.js';
import { ExpectedInvoiceNoticesService } from './expected-invoice-notices.service.js';
import { OverdueInvoiceNoticesService } from './overdue-invoice-notices.service.js';
import { PlanLimitNoticesService } from './plan-limit-notices.service.js';
import { VendorDocumentNoticesService } from './vendor-document-notices.service.js';
import { VendorPayoutNoticesService } from './vendor-payout-notices.service.js';
import { IncentiveNoticesService } from './incentive-notices.service.js';
import type {
  NotificationPreferencesResponse,
  UpdateNotificationPreferencesDto,
} from './dto/notification-preferences.dto.js';
import type { ListNotificationsQuery } from './dto/list-notifications.query.js';
import type {
  NotificationCount,
  NotificationPage,
  NotificationResponse,
} from './dto/notification.response.js';

/** The sweeps run at most once per person per this long on one instance; a bell poll in between reads stored rows only. */
const RAISE_EVERY_MS = 30 * 1000;
/** Most people tracked at once; the oldest entry goes first, which only costs one extra sweep. */
const MAX_TRACKED_USERS = 5000;

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const NOTIFICATION_SELECT = {
  id: true,
  kind: true,
  message: true,
  taskId: true,
  meetingId: true,
  month: true,
  clientId: true,
  slaKey: true,
  readAt: true,
  createdAt: true,
} satisfies Prisma.NotificationSelect;

type NotificationRow = Prisma.NotificationGetPayload<{
  select: typeof NOTIFICATION_SELECT;
}>;

function toResponse(row: NotificationRow): NotificationResponse {
  const { slaKey, ...rest } = row;
  return {
    ...rest,
    slaClock: slaClockOfKey(slaKey),
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * In-app notifications (T-403, D-019). Each person reads and marks only their own (`userId` =
 * caller, for every role); the only personal choice is the bell sound mute (T-2433, D-22433). Other modules write
 * them with `createNotifications` inside their own transactions; the one exception is the
 * interview reminder (T-770, D-104) and the SLA breach notice (T-889, D-199), raised here when
 * their recipient checks.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  /** When each person's sweeps last ran. Lost on restart, which only means one extra sweep. */
  private readonly raisedAt = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly reminders: InterviewRemindersService,
    private readonly slaEscalation: SlaEscalationService,
    private readonly overdue: OverdueInvoiceNoticesService,
    private readonly expectedInvoices: ExpectedInvoiceNoticesService,
    private readonly vendorDocuments: VendorDocumentNoticesService,
    private readonly vendorPayouts: VendorPayoutNoticesService,
    private readonly incentives: IncentiveNoticesService,
    private readonly planLimits: PlanLimitNoticesService,
  ) {}

  /**
   * Raises every on-read notice for the caller. Each sweep is guarded on its own, so one failing
   * sweep never takes the bell down (the rest still run and the stored notifications still list).
   */
  private async raiseAll(caller: Caller): Promise<void> {
    const nowMs = Date.now();
    const last = this.raisedAt.get(caller.id);
    if (last !== undefined && nowMs - last < RAISE_EVERY_MS) return;
    // Set before the first await so two polls at once run one sweep; a failed sweep clears it so the next poll retries.
    this.raisedAt.delete(caller.id);
    this.raisedAt.set(caller.id, nowMs);
    if (this.raisedAt.size > MAX_TRACKED_USERS) {
      const oldest = this.raisedAt.keys().next().value;
      if (oldest !== undefined) this.raisedAt.delete(oldest);
    }
    let failed = false;
    const sweeps: Array<[string, (c: Caller) => Promise<unknown>]> = [
      ['reminders', (c) => this.reminders.raiseFor(c)],
      ['slaEscalation', (c) => this.slaEscalation.raiseFor(c)],
      ['overdue', (c) => this.overdue.raiseFor(c)],
      ['expectedInvoices', (c) => this.expectedInvoices.raiseFor(c)],
      ['vendorDocuments', (c) => this.vendorDocuments.raiseFor(c)],
      ['vendorPayouts', (c) => this.vendorPayouts.raiseFor(c)],
      ['incentives', (c) => this.incentives.raiseFor(c)],
      ['planLimits', (c) => this.planLimits.raiseFor(c)],
    ];
    for (const [name, sweep] of sweeps) {
      try {
        await sweep(caller);
      } catch (error) {
        failed = true;
        this.logger.error(
          `Notice sweep ${name} failed: ${error instanceof Error ? error.name : 'unknown error'}`,
        );
      }
    }
    if (failed) this.raisedAt.delete(caller.id);
  }

  async list(
    caller: Caller,
    query: ListNotificationsQuery,
  ): Promise<NotificationPage> {
    await this.raiseAll(caller);
    const where: Prisma.NotificationWhereInput = {
      userId: caller.id,
      hidden: false,
      ...(query.kind ? { kind: query.kind } : {}),
      ...(query.kinds ? { AND: [{ kind: { in: query.kinds } }] } : {}),
      ...(query.unread === undefined
        ? {}
        : { readAt: query.unread ? null : { not: null } }),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.notification.findMany({
        where,
        select: NOTIFICATION_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.notification.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async unreadCount(caller: Caller): Promise<NotificationCount> {
    await this.raiseAll(caller);
    const count = await this.prisma.notification.count({
      where: { userId: caller.id, readAt: null, hidden: false },
    });
    return { count };
  }

  async markRead(caller: Caller, id: string): Promise<NotificationResponse> {
    const found = await this.prisma.notification.findFirst({
      where: { id, userId: caller.id, hidden: false },
      select: { readAt: true },
    });
    if (!found) throw new NotFoundException('This notification was not found.');
    const row = await this.prisma.notification.update({
      where: { id },
      data: { readAt: found.readAt ?? new Date() },
      select: NOTIFICATION_SELECT,
    });
    return toResponse(row);
  }

  /** The caller's own row only (T-2433, D-22433): no id comes from the client. */
  async preferences(caller: Caller): Promise<NotificationPreferencesResponse> {
    const me = await this.prisma.user.findFirstOrThrow({
      where: { id: caller.id, ...inAgency(caller) },
      select: { notificationSoundMuted: true },
    });
    return { soundMuted: me.notificationSoundMuted };
  }

  async setPreferences(
    caller: Caller,
    dto: UpdateNotificationPreferencesDto,
  ): Promise<NotificationPreferencesResponse> {
    const me = await this.prisma.user.update({
      where: { id: caller.id },
      data: { notificationSoundMuted: dto.soundMuted },
      select: { notificationSoundMuted: true },
    });
    return { soundMuted: me.notificationSoundMuted };
  }

  async markAllRead(caller: Caller): Promise<NotificationCount> {
    const { count } = await this.prisma.notification.updateMany({
      where: { userId: caller.id, readAt: null, hidden: false },
      data: { readAt: new Date() },
    });
    return { count };
  }
}
