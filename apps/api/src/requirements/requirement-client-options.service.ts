import { Injectable } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
import { requirementScope } from '../common/data-scope.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { RequirementClientOptionPage } from './dto/requirement-client-option.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/**
 * The clients of Add to pipeline's client step (T-2459, D-22459): approved, unarchived clients of the caller's agency with
 * at least one open, approved, unarchived requirement in the caller's `requirementScope`, so a Recruiter (no
 * `clients.view`) still picks a client first. Only id and name: it never widens `GET /clients`.
 */
@Injectable()
export class RequirementClientOptionsService {
  constructor(private readonly prisma: PrismaService) {}

  async options(
    caller: Caller,
    query: PaginationQuery,
  ): Promise<RequirementClientOptionPage> {
    const where: Prisma.ClientWhereInput = {
      AND: [
        inAgency(caller),
        { archivedAt: null },
        { approvalStatus: 'APPROVED' },
        {
          requirements: {
            some: {
              AND: [
                requirementScope(caller),
                { status: 'OPEN' },
                { approvalStatus: 'APPROVED' },
                { archivedAt: null },
              ],
            },
          },
        },
        query.q ? { name: { contains: query.q, mode: 'insensitive' } } : {},
      ],
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.client.findMany({
        where,
        select: { id: true, name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.client.count({ where }),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }
}
