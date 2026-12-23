import { Injectable } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
import { submissionScope } from '../common/data-scope.js';
import { LIVE_SUBMISSION } from '../common/live-submission.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  ClientTrackerOptionsQuery,
  ClientTrackerRequirementOptionsQuery,
} from './dto/client-tracker.query.js';
import type {
  ClientTrackerPersonPage,
  ClientTrackerRequirementOptionPage,
} from './dto/client-tracker.response.js';

type Caller = SessionUser;

const PERSON = { id: true, name: true } as const;
const BY_NAME = [{ name: 'asc' as const }, { id: 'asc' as const }];

/** The largest `Int` a requirement code can hold; longer digits are never a code. */
const INT_MAX = 2_147_483_647;

/** The rows of the caller's tracker: live submissions in their `submissionScope`. */
const trackerRows = (caller: Caller): Prisma.SubmissionWhereInput => ({
  AND: [submissionScope(caller), LIVE_SUBMISSION],
});

const nameHas = (q: string | undefined) =>
  q ? { name: { contains: q, mode: 'insensitive' as const } } : {};

/** `q` in the job title, or its code typed as `REQ-0012`, `0012` or `12`. */
function requirementHas(q: string | undefined): Prisma.RequirementWhereInput {
  if (!q) return {};
  const code = /^(?:REQ-?)?(\d{1,10})$/i.exec(q);
  return {
    OR: [
      { title: { contains: q, mode: 'insensitive' } },
      ...(code && Number(code[1]) <= INT_MAX
        ? [{ code: Number(code[1]) }]
        : []),
    ],
  };
}

/**
 * The choices of the client tracker's pickers (T-2503, D-22503): every client, job, aligning person and vendor (T-2512) that has at
 * least one row in the caller's tracker, whatever the job's status, so a closed job's data can still be picked. Apart
 * from `GET /requirements/client-options` (open jobs only, Add to pipeline) and `GET /clients`, which stay as they are.
 */
@Injectable()
export class ClientTrackerOptionsService {
  constructor(private readonly prisma: PrismaService) {}

  async clients(
    caller: Caller,
    query: ClientTrackerOptionsQuery,
  ): Promise<ClientTrackerPersonPage> {
    const where: Prisma.ClientWhereInput = {
      AND: [
        inAgency(caller),
        {
          requirements: {
            some: { submissions: { some: trackerRows(caller) } },
          },
        },
        query.id ? { id: query.id } : {},
        nameHas(query.q),
      ],
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.client.findMany({
        where,
        select: PERSON,
        orderBy: BY_NAME,
        ...pageArgs(query),
      }),
      this.prisma.client.count({ where }),
    ]);
    return page(query, items, total);
  }

  async requirements(
    caller: Caller,
    query: ClientTrackerRequirementOptionsQuery,
  ): Promise<ClientTrackerRequirementOptionPage> {
    const where: Prisma.RequirementWhereInput = {
      AND: [
        { client: inAgency(caller) },
        { submissions: { some: trackerRows(caller) } },
        query.clientId ? { clientId: query.clientId } : {},
        query.id ? { id: query.id } : {},
        requirementHas(query.q),
      ],
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.requirement.findMany({
        where,
        select: { id: true, code: true, title: true },
        orderBy: [{ title: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.requirement.count({ where }),
    ]);
    return page(query, items, total);
  }

  /** Who aligned the caller's rows, people who left included: their rows are still in the tracker. */
  async owners(
    caller: Caller,
    query: ClientTrackerOptionsQuery,
  ): Promise<ClientTrackerPersonPage> {
    const where: Prisma.UserWhereInput = {
      AND: [
        inAgency(caller),
        { ownedSubmissions: { some: trackerRows(caller) } },
        query.id ? { id: query.id } : {},
        nameHas(query.q),
      ],
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: PERSON,
        orderBy: BY_NAME,
        ...pageArgs(query),
      }),
      this.prisma.user.count({ where }),
    ]);
    return page(query, items, total);
  }

  /** The vendors whose candidates are in the caller's rows (T-2512), any vendor status. */
  async vendors(
    caller: Caller,
    query: ClientTrackerOptionsQuery,
  ): Promise<ClientTrackerPersonPage> {
    const where: Prisma.VendorWhereInput = {
      AND: [
        inAgency(caller),
        {
          candidates: { some: { submissions: { some: trackerRows(caller) } } },
        },
        query.id ? { id: query.id } : {},
        nameHas(query.q),
      ],
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.vendor.findMany({
        where,
        select: PERSON,
        orderBy: BY_NAME,
        ...pageArgs(query),
      }),
      this.prisma.vendor.count({ where }),
    ]);
    return page(query, items, total);
  }
}

function page<T>(query: PaginationQuery, items: T[], total: number) {
  return { items, total, page: query.page, pageSize: query.pageSize };
}
