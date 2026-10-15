import { Injectable, NotFoundException } from '@nestjs/common';
import type { VendorSession } from '../auth/vendor-session.js';
import { vendorRequirementScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  ListPortalRequirementsQuery,
  PortalRequirementPage,
  PortalRequirementResponse,
} from './dto/portal-requirement.response.js';
import { jdFileName, jdText } from './jd-file.js';

const NOT_FOUND = 'This requirement was not found.';

/** The fields of `PortalRequirementResponse`: nothing about the client, fee, staff or other vendors. */
const REQUIREMENT_SELECT = {
  id: true,
  title: true,
  location: true,
  description: true,
} satisfies Prisma.RequirementSelect;

/** A requirement the vendor may see: shared with it, open, not archived, client not archived (D-051, D-016). */
function visibleTo(vendorId: string): Prisma.RequirementWhereInput {
  return {
    AND: [
      vendorRequirementScope(vendorId),
      { archivedAt: null },
      { status: 'OPEN' },
      { client: { archivedAt: null } },
    ],
  };
}

export type JdDownload = { fileName: string; content: Buffer };

/**
 * The requirements shared with the signed-in vendor, for the portal (T-705, D-051). Every query is
 * limited by `vendorRequirementScope(vendor.id)`; one that is not shared with this vendor, is
 * closed or archived, or does not exist is the same 404, so no id reveals another vendor's job.
 */
@Injectable()
export class VendorPortalRequirementsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    vendor: VendorSession,
    query: ListPortalRequirementsQuery,
  ): Promise<PortalRequirementPage> {
    const filters: Prisma.RequirementWhereInput[] = [visibleTo(vendor.id)];
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({ OR: [{ title: contains }, { location: contains }] });
    }
    const where: Prisma.RequirementWhereInput = { AND: filters };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.requirement.findMany({
        where,
        select: REQUIREMENT_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.requirement.count({ where }),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  async findOne(
    vendor: VendorSession,
    id: string,
  ): Promise<PortalRequirementResponse> {
    const row = await this.prisma.requirement.findFirst({
      where: { AND: [{ id }, visibleTo(vendor.id)] },
      select: REQUIREMENT_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return row;
  }

  /** The job description as a UTF-8 text file (`jdText`). */
  async jd(vendor: VendorSession, id: string): Promise<JdDownload> {
    const row = await this.findOne(vendor, id);
    return {
      fileName: jdFileName(row.title),
      content: Buffer.from(jdText(row), 'utf8'),
    };
  }
}
