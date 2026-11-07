import { Injectable, NotFoundException } from '@nestjs/common';
import { requirementScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import type {
  ListRequirementVendorResponsesQuery,
  RequirementVendorResponsePage,
} from './dto/requirement-vendor-response.dto.js';
import { NOT_FOUND } from './requirements.service.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/**
 * What vendors answered on a job (T-879, F-146, D-259). Staff read it through `requirementScope`
 * (out of scope or missing = 404); the vendor writes it from the portal. Read only here.
 */
@Injectable()
export class RequirementVendorResponsesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    id: string,
    query: ListRequirementVendorResponsesQuery,
  ): Promise<RequirementVendorResponsePage> {
    const job = await this.prisma.requirement.findFirst({
      where: { AND: [{ id }, requirementScope(caller)] },
      select: { id: true },
    });
    if (!job) throw new NotFoundException(NOT_FOUND);
    const forJob: Prisma.VendorJobResponseWhereInput = { requirementId: id };
    const where: Prisma.VendorJobResponseWhereInput = query.response
      ? { ...forJob, response: query.response }
      : forJob;
    const [rows, total, grouped] = await this.prisma.$transaction([
      this.prisma.vendorJobResponse.findMany({
        where,
        select: {
          vendorId: true,
          response: true,
          note: true,
          respondedAt: true,
          vendor: { select: { code: true, name: true } },
        },
        orderBy: [{ respondedAt: 'desc' }, { vendorId: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.vendorJobResponse.count({ where }),
      this.prisma.vendorJobResponse.groupBy({
        by: ['response'],
        where: forJob,
        orderBy: { response: 'asc' },
        _count: { _all: true },
      }),
    ]);
    const count = (kind: 'ACCEPTED' | 'INTERESTED' | 'DECLINED') =>
      grouped.find((g) => g.response === kind)?._count._all ?? 0;
    return {
      items: rows.map(({ vendor, ...row }) => ({
        ...row,
        vendorCode: vendor.code,
        vendorName: vendor.name,
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
      counts: {
        accepted: count('ACCEPTED'),
        interested: count('INTERESTED'),
        declined: count('DECLINED'),
      },
    };
  }
}
