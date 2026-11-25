import { Injectable, NotFoundException } from '@nestjs/common';
import { NOTIFICATION_KIND_LABEL } from '@fa/shared';
import type { VendorSession } from '../auth/vendor-session.js';
import { pageArgs } from '../common/pagination.query.js';
import type { ListPortalNotificationsQuery } from './dto/list-portal-notifications.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { PortalNotificationPage } from './dto/portal-notification.response.js';

/**
 * The signed-in vendor's own portal notices (T-2153, D-22153), written by `createVendorNotifications`: its
 * registration review and the replacement reminders of its dropped candidates. Every query is the session vendor's;
 * hidden rows (in-app switched off, email only) are never listed.
 */
@Injectable()
export class VendorPortalNotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    vendor: VendorSession,
    query: ListPortalNotificationsQuery,
  ): Promise<PortalNotificationPage> {
    const where: Prisma.VendorNotificationWhereInput = {
      vendorId: vendor.id,
      hidden: false,
      readAt: null,
      ...(query.kinds ? { kind: { in: query.kinds } } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.vendorNotification.findMany({
        where,
        select: { id: true, kind: true, message: true, createdAt: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.vendorNotification.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        ...r,
        label: NOTIFICATION_KIND_LABEL[r.kind],
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Sets the read time once; another vendor's notice is the same 404 as a missing one. */
  async markRead(vendor: VendorSession, id: string): Promise<void> {
    const found = await this.prisma.vendorNotification.findFirst({
      where: { id, vendorId: vendor.id, hidden: false },
      select: { id: true },
    });
    if (!found) throw new NotFoundException('This notice was not found.');
    await this.prisma.vendorNotification.updateMany({
      where: { id, vendorId: vendor.id, readAt: null },
      data: { readAt: new Date() },
    });
  }
}
