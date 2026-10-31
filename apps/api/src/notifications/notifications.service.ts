import { Injectable, NotFoundException } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { pageArgs } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { InterviewRemindersService } from './interview-reminders.service.js';
import type { ListNotificationsQuery } from './dto/list-notifications.query.js';
import type {
  NotificationCount,
  NotificationPage,
  NotificationResponse,
} from './dto/notification.response.js';

type Caller = Pick<SessionUser, 'id' | 'role'>;

const NOTIFICATION_SELECT = {
  id: true,
  kind: true,
  message: true,
  taskId: true,
  meetingId: true,
  month: true,
  readAt: true,
  createdAt: true,
} satisfies Prisma.NotificationSelect;

type NotificationRow = Prisma.NotificationGetPayload<{
  select: typeof NOTIFICATION_SELECT;
}>;

function toResponse(row: NotificationRow): NotificationResponse {
  return {
    ...row,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * In-app notifications (T-403, D-019). Each person reads and marks only their own (`userId` =
 * caller, for every role). Other modules write them inside their own transactions; the one
 * exception is the interview reminder, raised here when its recipient checks (T-770, D-102).
 */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reminders: InterviewRemindersService,
  ) {}

  async list(
    caller: Caller,
    query: ListNotificationsQuery,
  ): Promise<NotificationPage> {
    await this.reminders.raiseFor(caller);
    const where: Prisma.NotificationWhereInput = {
      userId: caller.id,
      ...(query.kind ? { kind: query.kind } : {}),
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
    await this.reminders.raiseFor(caller);
    const count = await this.prisma.notification.count({
      where: { userId: caller.id, readAt: null },
    });
    return { count };
  }

  async markRead(caller: Caller, id: string): Promise<NotificationResponse> {
    const found = await this.prisma.notification.findFirst({
      where: { id, userId: caller.id },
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

  async markAllRead(caller: Caller): Promise<NotificationCount> {
    const { count } = await this.prisma.notification.updateMany({
      where: { userId: caller.id, readAt: null },
      data: { readAt: new Date() },
    });
    return { count };
  }
}
