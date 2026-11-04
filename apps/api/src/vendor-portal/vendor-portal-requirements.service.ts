import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { MAX_PRESCREEN_QUESTIONS } from '@fa/shared';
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
import {
  JD_ZIP_FILE_NAME,
  JD_ZIP_MAX,
  jdFileName,
  jdText,
  jdZip,
} from './jd-file.js';

const NOT_FOUND = 'This requirement was not found.';
const NONE_SHARED = 'No requirements have been shared with you yet.';
export const TOO_MANY_FOR_ZIP = `You have more than ${JD_ZIP_MAX} available requirements. Download them one at a time.`;

/** The job fields of `PortalRequirementResponse`: nothing about the client, fee, staff or other vendors. */
const JD_SELECT = {
  id: true,
  title: true,
  location: true,
  description: true,
} satisfies Prisma.RequirementSelect;

/** `JD_SELECT` and the questions: the fields of `PortalRequirementResponse`. */
const REQUIREMENT_SELECT = {
  ...JD_SELECT,
  // Live questions only, without the answer key (`knockout`, `expectedYes`, `minNumber`, `score`, D-181).
  prescreenQuestions: {
    where: { archivedAt: null },
    select: { id: true, text: true, type: true, mandatory: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: MAX_PRESCREEN_QUESTIONS,
  },
} satisfies Prisma.RequirementSelect;

/** A requirement the vendor may see: shared with it, open, approved (D-234), not archived, client not archived (D-051, D-016). */
export function visibleTo(vendorId: string): Prisma.RequirementWhereInput {
  return {
    AND: [
      vendorRequirementScope(vendorId),
      { archivedAt: null },
      { status: 'OPEN' },
      { approvalStatus: 'APPROVED' },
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

  /**
   * Every open requirement shared with the vendor as one zip, a text file per job (T-708). Only the
   * four portal fields are read, so the archive can hold nothing of the client. 404 when nothing is
   * shared, 400 when more than `JD_ZIP_MAX` are.
   */
  async jdZip(vendor: VendorSession): Promise<JdDownload> {
    const rows = await this.prisma.requirement.findMany({
      where: visibleTo(vendor.id),
      select: JD_SELECT,
      orderBy: [{ title: 'asc' }, { id: 'asc' }],
      take: JD_ZIP_MAX + 1,
    });
    if (rows.length === 0) throw new NotFoundException(NONE_SHARED);
    if (rows.length > JD_ZIP_MAX)
      throw new BadRequestException(TOO_MANY_FOR_ZIP);
    return { fileName: JD_ZIP_FILE_NAME, content: jdZip(rows) };
  }
}
