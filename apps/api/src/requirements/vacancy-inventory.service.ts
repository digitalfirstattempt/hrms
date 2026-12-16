import {
  Injectable,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { requirementScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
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
 * Most requirements one inventory call sums. A call past this is refused (422) instead of reading without
 * bound; the caller narrows it with the client filter or search.
 */
export const MAX_INVENTORY_REQUIREMENTS = 20_000;

/**
 * Vacancy inventory (T-838, F-105, D-195): the openings of the requirements in the caller's scope by state, in
 * total and per client. Read-only and derived from the requirement's status, openings and Joined candidates
 * (`JOINED_LIVE`, the same count as `joinedCount`), so it never disagrees with the Requirements list. Archived
 * requirements are left out. The sum reads the requirements in keyset chunks, one short read each (no long
 * transaction, so a row changing between chunks can shift a count by one, which a live dashboard tolerates),
 * up to `MAX_INVENTORY_REQUIREMENTS`; only the page of clients is read from the database.
 */
@Injectable()
export class VacancyInventoryService {
  private readonly logger = new Logger(VacancyInventoryService.name);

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

    const totals = emptyCounts();
    const byClient = new Map<string, VacancyCounts>();
    let after: string | undefined;
    let scanned = 0;
    for (;;) {
      const rows = await this.prisma.requirement.findMany({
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
      scanned += rows.length;
    if (scanned > MAX_INVENTORY_REQUIREMENTS) {
      this.logger.warn(
        `Vacancy inventory refused: more than ${MAX_INVENTORY_REQUIREMENTS} requirements for agency ${caller.agencyId}.`,
      );
      throw new UnprocessableEntityException(
        'Too many requirements to total at once. Filter by client or search and try again.',
      );
    }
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

    const clients = await this.prisma.client.findMany({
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
  }
}
