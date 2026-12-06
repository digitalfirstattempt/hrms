import { Injectable } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { requirementScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { VacancyInventoryQuery } from './dto/vacancy-inventory.query.js';
import type {
  VacancyClientRow,
  VacancyInventoryPage,
} from './dto/vacancy-inventory.response.js';
import { JOINED_LIVE } from './filled-rule.js';
import {
  addRequirement,
  emptyCounts,
  type VacancyCounts,
} from './vacancy-counts.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/** Requirements read per query while summing, so memory stays flat however many the caller can see. */
const CHUNK = 500;

/**
 * Vacancy inventory (T-838, F-105, D-195): the openings of the requirements in the caller's scope by state, in
 * total and per client. Read-only and derived from the requirement's status, openings and Joined candidates
 * (`JOINED_LIVE`, the same count as `joinedCount`), so it never disagrees with the Requirements list. Archived
 * requirements are left out. The sum reads the requirements in keyset chunks inside one repeatable-read
 * transaction; only the page of clients is read from the database.
 */
@Injectable()
export class VacancyInventoryService {
  constructor(private readonly prisma: PrismaService) {}

  async inventory(
    caller: Caller,
    query: VacancyInventoryQuery,
  ): Promise<VacancyInventoryPage> {
    const filters: Prisma.RequirementWhereInput[] = [
      requirementScope(caller),
      { archivedAt: null },
    ];
    if (query.clientId) filters.push({ clientId: query.clientId });
    if (query.q) {
      filters.push({
        client: { name: { contains: query.q, mode: 'insensitive' } },
      });
    }
    const where: Prisma.RequirementWhereInput = { AND: filters };

    return this.prisma.$transaction(async (tx) => {
      const totals = emptyCounts();
      const byClient = new Map<string, VacancyCounts>();
      let after: string | undefined;
      for (;;) {
        const rows = await tx.requirement.findMany({
          where,
          select: {
            id: true,
            clientId: true,
            status: true,
            openings: true,
            _count: { select: { submissions: { where: JOINED_LIVE } } },
          },
          orderBy: { id: 'asc' },
          take: CHUNK,
          ...(after ? { cursor: { id: after }, skip: 1 } : {}),
        });
        for (const r of rows) {
          const job = {
            status: r.status,
            openings: r.openings,
            joined: r._count.submissions,
          };
          addRequirement(totals, job);
          let counts = byClient.get(r.clientId);
          if (!counts) {
            counts = emptyCounts();
            byClient.set(r.clientId, counts);
          }
          addRequirement(counts, job);
        }
        if (rows.length < CHUNK) break;
        after = rows[rows.length - 1]?.id;
      }

      const clients = await tx.client.findMany({
        where: { id: { in: [...byClient.keys()] } },
        select: { id: true, code: true, name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      });
      const items: VacancyClientRow[] = clients.map((client) => ({
        client,
        ...(byClient.get(client.id) ?? emptyCounts()),
      }));
      return {
        items,
        // Every requirement has a client, so the clients with a requirement are the keys of the sums.
        total: byClient.size,
        page: query.page,
        pageSize: query.pageSize,
        totals,
      };
    }, READ_TRANSACTION);
  }
}
