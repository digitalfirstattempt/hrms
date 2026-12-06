import { Injectable, NotFoundException } from '@nestjs/common';
import type { VendorSession } from '../auth/vendor-session.js';
import { pageArgs } from '../common/pagination.query.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { VendorVisibilityService } from '../vendor-visibility/vendor-visibility.service.js';
import type {
  PortalJobOpenNotice,
  PortalJobOpenNoticePage,
} from './dto/job-open-notice.response.js';

/** How long before the head start ended a job may have been published and still earn a notice (D-925). */
const LOOKBACK_MS = 7 * 24 * 3_600_000;

/**
 * "A held job is now open to you" (T-1111, D-925). Only a standard vendor (one with a head-start window, D-360) gets one:
 * for a job published to every vendor, now visible to it through `visibleWhere` (the one door, D-362) and published
 * recently enough to have been held. The rows are written when the vendor's portal reads them, once per vendor and job
 * (`skipDuplicates`), so a held job that never opens writes nothing. Every query is the signed-in vendor's own.
 */
@Injectable()
export class VendorPortalJobOpenNoticesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: VendorVisibilityService,
  ) {}

  async list(
    vendor: VendorSession,
    query: PaginationQuery,
  ): Promise<PortalJobOpenNoticePage> {
    const visible = await this.visibility.visibleWhere(vendor);
    await this.materialize(vendor, visible);
    const where: Prisma.VendorJobOpenNoticeWhereInput = {
      AND: [{ vendorId: vendor.id, seenAt: null }, { requirement: visible }],
    };
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.vendorJobOpenNotice.findMany({
        where,
        select: {
          id: true,
          requirementId: true,
          createdAt: true,
          requirement: { select: { title: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      });
      const total = await tx.vendorJobOpenNotice.count({ where });
      return {
        items: rows.map((r): PortalJobOpenNotice => ({
          id: r.id,
          requirementId: r.requirementId,
          jobTitle: r.requirement.title,
          openedAt: r.createdAt,
        })),
        total,
        page: query.page,
        pageSize: query.pageSize,
      };
    }, READ_TRANSACTION);
  }

  /** Sets the read time once; another vendor's notice is the same 404 as a missing one. */
  async markSeen(vendor: VendorSession, id: string): Promise<void> {
    const found = await this.prisma.vendorJobOpenNotice.findFirst({
      where: { id, vendorId: vendor.id },
      select: { id: true },
    });
    if (!found) throw new NotFoundException('This notice was not found.');
    await this.prisma.vendorJobOpenNotice.updateMany({
      where: { id, vendorId: vendor.id, seenAt: null },
      data: { seenAt: new Date() },
    });
  }

  private async materialize(
    vendor: VendorSession,
    visible: Prisma.RequirementWhereInput,
  ): Promise<void> {
    const rule = await this.visibility.rule(vendor.agencyId);
    if (!rule.enabled || rule.headStartHours <= 0) return;
    const access = await this.visibility.accessFor(vendor);
    // No window = a priority vendor: it sees every job at once, nothing was held.
    if (!access.cutoff) return;
    const ids = await this.prisma.requirement.findMany({
      where: {
        AND: [
          visible,
          {
            publishedToVendors: true,
            publishedAt: {
              gte: new Date(access.cutoff.getTime() - LOOKBACK_MS),
            },
            vendorAssignments: { none: { vendorId: vendor.id } },
            // Jobs already noticed are left out and the oldest come first, so a vendor with more than 200
            // eligible jobs is told of all of them over later reads, not the same first 200 every time.
            vendorJobOpenNotices: { none: { vendorId: vendor.id } },
          },
        ],
      },
      select: { id: true },
      orderBy: [{ publishedAt: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    if (ids.length === 0) return;
    await this.prisma.vendorJobOpenNotice.createMany({
      data: ids.map((r) => ({ vendorId: vendor.id, requirementId: r.id })),
      skipDuplicates: true,
    });
  }
}
