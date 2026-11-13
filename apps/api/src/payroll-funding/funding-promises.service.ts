import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { invoiceClientScope } from '../common/data-scope.js';
import {
  fromDbDate,
  indiaDay,
  monthStartOf,
  toDbDate,
} from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockClient, CLIENT_NOT_FOUND } from '../clients/lock-client.js';
import type { CreateFundingPromiseDto } from './dto/create-funding-promise.dto.js';
import type {
  FundingPromisePage,
  FundingPromiseResponse,
} from './dto/funding-promise.response.js';
import type { ListFundingPromisesQuery } from './dto/list-funding-promises.query.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/** Most live promises one client may have for one month. */
export const MAX_LIVE_PROMISES = 20;

const SELECT = {
  id: true,
  clientId: true,
  month: true,
  amountPaise: true,
  expectedOn: true,
  note: true,
  createdAt: true,
  archivedAt: true,
  createdBy: { select: { name: true } },
} satisfies Prisma.ClientFundingPromiseSelect;

type Row = Prisma.ClientFundingPromiseGetPayload<{ select: typeof SELECT }>;

function respond(row: Row): FundingPromiseResponse {
  return {
    id: row.id,
    clientId: row.clientId,
    month: fromDbDate(row.month).slice(0, 7),
    amountPaise: row.amountPaise,
    expectedOn: fromDbDate(row.expectedOn),
    note: row.note,
    createdByName: row.createdBy.name,
    createdAt: row.createdAt.toISOString(),
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
  };
}

/**
 * Funding promises (T-1162, D-1114): a forecast of money a client will put up for a work month. It moves nothing
 * on the ledger; the payroll funding report reads live promises as "expected" (`payroll-funding-sql.ts`). Reads and
 * writes go through `invoiceClientScope` (Owner and Accounts all, a Manager their clients); a client or promise outside
 * it is a 404. Never deleted: cancelling stamps `archivedAt` and who.
 */
@Injectable()
export class FundingPromisesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: ListFundingPromisesQuery,
  ): Promise<FundingPromisePage> {
    const where: Prisma.ClientFundingPromiseWhereInput = {
      AND: [
        { client: invoiceClientScope(caller) },
        { month: toDbDate(`${query.month}-01`) },
        query.clientId ? { clientId: query.clientId } : {},
      ],
    };
    const [rows, total] = await this.prisma.$transaction(
      [
        this.prisma.clientFundingPromise.findMany({
          where,
          select: SELECT,
          orderBy: [{ expectedOn: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
          ...pageArgs(query),
        }),
        this.prisma.clientFundingPromise.count({ where }),
      ],
      READ_TRANSACTION,
    );
    return {
      items: rows.map(respond),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async create(
    caller: Caller,
    dto: CreateFundingPromiseDto,
    now = new Date(),
  ): Promise<FundingPromiseResponse> {
    if (dto.expectedOn < indiaDay(now)) {
      throw new BadRequestException('The promised day cannot be in the past.');
    }
    const client = await this.prisma.client.findFirst({
      where: {
        AND: [
          { id: dto.clientId },
          invoiceClientScope(caller),
          { archivedAt: null },
        ],
      },
      select: { id: true },
    });
    if (!client) throw new NotFoundException(CLIENT_NOT_FOUND);
    const month = toDbDate(monthStartOf(`${dto.month}-01`));
    return this.prisma.$transaction(async (tx) => {
      await lockClient(tx, client.id);
      const live = await tx.clientFundingPromise.count({
        where: { clientId: client.id, month, archivedAt: null },
      });
      if (live >= MAX_LIVE_PROMISES) {
        throw new ConflictException(
          `A client can have at most ${MAX_LIVE_PROMISES} promises for one month. Cancel one first.`,
        );
      }
      const row = await tx.clientFundingPromise.create({
        data: {
          clientId: client.id,
          month,
          amountPaise: dto.amountPaise,
          expectedOn: toDbDate(dto.expectedOn),
          note: dto.note ?? null,
          createdById: caller.id,
        },
        select: SELECT,
      });
      return respond(row);
    });
  }

  async cancel(caller: Caller, id: string): Promise<FundingPromiseResponse> {
    const found = await this.prisma.clientFundingPromise.findFirst({
      where: {
        AND: [
          { id },
          { archivedAt: null },
          { client: invoiceClientScope(caller) },
        ],
      },
      select: { id: true },
    });
    if (!found) throw new NotFoundException('This promise was not found.');
    const done = await this.prisma.clientFundingPromise.updateMany({
      where: { id, archivedAt: null },
      data: { archivedAt: new Date(), archivedById: caller.id },
    });
    if (done.count === 0) {
      throw new ConflictException('This promise was already cancelled.');
    }
    const row = await this.prisma.clientFundingPromise.findUniqueOrThrow({
      where: { id },
      select: SELECT,
    });
    return respond(row);
  }
}
