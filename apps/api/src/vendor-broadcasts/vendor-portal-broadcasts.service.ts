import { Injectable, NotFoundException } from '@nestjs/common';
import type { VendorSession } from '../auth/vendor-session.js';
import { pageArgs } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { VendorVisibilityService } from '../vendor-visibility/vendor-visibility.service.js';
import type { ListPortalBroadcastsQuery } from './dto/list-vendor-broadcasts.query.js';
import type {
  PortalBroadcast,
  PortalBroadcastPage,
} from './dto/vendor-broadcast.response.js';

const NOT_FOUND = 'This broadcast was not found.';

const SELECT = {
  broadcastId: true,
  seenAt: true,
  broadcast: {
    select: {
      kind: true,
      jobTitle: true,
      message: true,
      createdAt: true,
      requirementId: true,
    },
  },
} satisfies Prisma.VendorBroadcastRecipientSelect;

type Row = Prisma.VendorBroadcastRecipientGetPayload<{ select: typeof SELECT }>;

/**
 * The broadcasts sent to the signed-in vendor (T-890, D-301). Every query is limited to the
 * vendor's own recipient rows; someone else's broadcast is the same 404 as a missing one. A vendor
 * sees the kind, the job's title as sent, the message and its own read time: no staff name, no
 * other recipient, no client.
 */
@Injectable()
export class VendorPortalBroadcastsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: VendorVisibilityService,
  ) {}

  async list(
    vendor: VendorSession,
    query: ListPortalBroadcastsQuery,
  ): Promise<PortalBroadcastPage> {
    const own: Prisma.VendorBroadcastRecipientWhereInput = {
      vendorId: vendor.id,
    };
    const where = query.unread ? { ...own, seenAt: null } : own;
    const visible = await this.visibility.visibleWhere(vendor);
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.vendorBroadcastRecipient.findMany({
        where,
        select: SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      });
      const total = await tx.vendorBroadcastRecipient.count({ where });
      const unread = await tx.vendorBroadcastRecipient.count({
        where: { ...own, seenAt: null },
      });
      const open = await tx.requirement.findMany({
        where: {
          AND: [
            { id: { in: rows.map((r) => r.broadcast.requirementId) } },
            visible,
          ],
        },
        select: { id: true },
      });
      const openIds = new Set(open.map((r) => r.id));
      return {
        items: rows.map((r) => this.toPortal(r, openIds)),
        total,
        page: query.page,
        pageSize: query.pageSize,
        unread,
      };
    }, READ_TRANSACTION);
  }

  /** Marks the vendor's copy seen the first time it is opened; later calls change nothing. */
  async markSeen(vendor: VendorSession, id: string): Promise<PortalBroadcast> {
    await this.prisma.vendorBroadcastRecipient.updateMany({
      where: { broadcastId: id, vendorId: vendor.id, seenAt: null },
      data: { seenAt: new Date() },
    });
    const row = await this.prisma.vendorBroadcastRecipient.findFirst({
      where: { broadcastId: id, vendorId: vendor.id },
      select: SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    const open = await this.prisma.requirement.findFirst({
      where: {
        AND: [
          { id: row.broadcast.requirementId },
          await this.visibility.visibleWhere(vendor),
        ],
      },
      select: { id: true },
    });
    return this.toPortal(row, new Set(open ? [open.id] : []));
  }

  private toPortal(row: Row, openIds: Set<string>): PortalBroadcast {
    const { broadcast } = row;
    return {
      id: row.broadcastId,
      kind: broadcast.kind,
      jobTitle: broadcast.jobTitle,
      message: broadcast.message,
      sentAt: broadcast.createdAt,
      seenAt: row.seenAt,
      requirementId: openIds.has(broadcast.requirementId)
        ? broadcast.requirementId
        : null,
    };
  }
}
