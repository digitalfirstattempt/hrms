import { MANAGEMENT_ROLES, canManage, isOwner } from '@fa/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
import { notifyCover } from '../common/cover-notices.js';
import { clientWriteScope } from '../common/data-scope.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  moveLeadsToCover,
  returnLeadsFromCover,
  type LeadCover,
} from './client-cover-leads.js';
import type {
  ClientCoverPage,
  ClientCoverResponse,
  CreateClientCoverDto,
} from './dto/client-cover.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;
type Tx = Prisma.TransactionClient;

const NOT_FOUND = 'This client was not found.';
const COVER_NOT_FOUND = 'This cover was not found.';
const MANAGER_ONLY = 'Only the Owner or a Manager can set up or end a cover.';

const STAFF = { select: { id: true, name: true, role: true } } as const;
const COVER_SELECT = {
  id: true,
  fromUser: STAFF,
  toUser: STAFF,
  startsOn: true,
  endsOn: true,
  status: true,
  createdBy: STAFF,
  createdAt: true,
} as const;

type CoverRow = Prisma.ClientCoverGetPayload<{ select: typeof COVER_SELECT }>;

function toResponse(row: CoverRow): ClientCoverResponse {
  return {
    id: row.id,
    fromUser: row.fromUser,
    toUser: row.toUser,
    startsOn: fromDbDate(row.startsOn),
    endsOn: fromDbDate(row.endsOn),
    status: row.status,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
  };
}

/** An active Owner or Manager: the people who may run a client (`clients.managerId`, D-016). */
function mayRunClients(user: {
  role: string;
  archivedAt: Date | null;
}): boolean {
  return (
    user.archivedAt === null &&
    MANAGEMENT_ROLES.some((role) => role === user.role)
  );
}

async function lockClient(tx: Tx, id: string): Promise<void> {
  const [locked] = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "clients" WHERE "id" = ${id} FOR UPDATE`;
  if (!locked) throw new NotFoundException(NOT_FOUND);
}

/**
 * Temporary cover of a client's manager (T-1901, D-2301, Excel FLOW-052): another Owner or Manager runs the client
 * (`clients.managerId`) between two India days and the manager is put back the day after. The same start and end steps
 * as requirement covers (guarded status updates under the client row lock, run by `ClientCoverRunner`); each swap writes a
 * `client_changes` row and tells the two people (`CLIENT_COVER`). The Owner, or the Manager who runs the client, sets one up;
 * the Owner or either of the two people ends it early. The covered person's open prospects and their inquiries go with
 * the cover and come back at its end (T-2156, D-22156, `client-cover-leads.ts`).
 */
@Injectable()
export class ClientCoversService {
  private readonly logger = new Logger(ClientCoversService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Covers of a client, newest first: for whoever may write it now, or either person of one of its covers. */
  async list(
    caller: Caller,
    clientId: string,
    query: PaginationQuery,
  ): Promise<ClientCoverPage> {
    if (!canManage(caller.role)) throw new ForbiddenException(MANAGER_ONLY);
    const row = await this.prisma.client.findFirst({
      where: {
        AND: [
          { id: clientId },
          inAgency(caller),
          {
            OR: [
              clientWriteScope(caller),
              {
                managerCovers: {
                  some: {
                    OR: [{ fromUserId: caller.id }, { toUserId: caller.id }],
                  },
                },
              },
            ],
          },
        ],
      },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    const where: Prisma.ClientCoverWhereInput = { clientId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientCover.findMany({
        where,
        select: COVER_SELECT,
        orderBy: [{ startsOn: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.clientCover.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async create(
    caller: Caller,
    clientId: string,
    dto: CreateClientCoverDto,
    now: Date = new Date(),
  ): Promise<ClientCoverResponse> {
    if (!canManage(caller.role)) throw new ForbiddenException(MANAGER_ONLY);
    const client = await this.prisma.client.findFirst({
      where: {
        AND: [
          { id: clientId },
          { archivedAt: null },
          inAgency(caller),
          clientWriteScope(caller),
        ],
      },
      select: { id: true },
    });
    if (!client) throw new NotFoundException(NOT_FOUND);
    const today = indiaDay(now);
    if (dto.startsOn < today) {
      throw new BadRequestException('The cover cannot start in the past.');
    }
    if (dto.endsOn < dto.startsOn) {
      throw new BadRequestException(
        'The end date cannot be before the start date.',
      );
    }
    const cover = await this.prisma.user.findFirst({
      where: {
        id: dto.toUserId,
        ...inAgency(caller),
        role: { in: [...MANAGEMENT_ROLES] },
        archivedAt: null,
      },
      select: { id: true },
    });
    if (!cover) {
      throw new BadRequestException(
        'Choose an active manager or the Owner to cover.',
      );
    }
    const id = await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      const { managerId } = await tx.client.findUniqueOrThrow({
        where: { id: clientId },
        select: { managerId: true },
      });
      if (managerId === dto.toUserId) {
        throw new BadRequestException(
          'Choose someone other than the manager who runs this client.',
        );
      }
      const open = await tx.clientCover.count({
        where: { clientId, status: { in: ['PENDING', 'ACTIVE'] } },
      });
      if (open > 0) {
        throw new ConflictException(
          'This client already has a cover. End it before setting up another.',
        );
      }
      const created = await tx.clientCover.create({
        data: {
          clientId,
          fromUserId: managerId,
          toUserId: dto.toUserId,
          startsOn: toDbDate(dto.startsOn),
          endsOn: toDbDate(dto.endsOn),
          createdById: caller.id,
        },
        select: { id: true },
      });
      if (dto.startsOn <= today) await this.start(tx, created.id);
      return created.id;
    });
    return this.one(id);
  }

  /** Ends a cover now: a waiting one is cancelled, a running one hands the client back at once. */
  async cancel(
    caller: Caller,
    clientId: string,
    coverId: string,
  ): Promise<ClientCoverResponse> {
    if (!canManage(caller.role)) throw new ForbiddenException(MANAGER_ONLY);
    const mine: Prisma.ClientCoverWhereInput = isOwner(caller.role)
      ? {}
      : { OR: [{ fromUserId: caller.id }, { toUserId: caller.id }] };
    const found = await this.prisma.clientCover.findFirst({
      where: {
        AND: [{ id: coverId, clientId, client: inAgency(caller) }, mine],
      },
      select: { id: true },
    });
    if (!found) throw new NotFoundException(COVER_NOT_FOUND);
    await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      const { status } = await tx.clientCover.findUniqueOrThrow({
        where: { id: coverId },
        select: { status: true },
      });
      if (status === 'PENDING') {
        await tx.clientCover.updateMany({
          where: { id: coverId, status: 'PENDING' },
          data: { status: 'CANCELLED' },
        });
      } else if (status === 'ACTIVE') {
        await this.end(tx, coverId, 'CANCELLED');
      } else {
        throw new ConflictException('This cover has already finished.');
      }
    });
    return this.one(coverId);
  }

  /**
   * Called inside the archive transaction of a client (it already holds the client row lock): cancels every pending
   * cover and ends every active one, handing the client and its prospects back, so no cover is left that the runner
   * could never process for an archived client.
   */
  async endAllForArchive(tx: Tx, clientId: string): Promise<void> {
    const live = await tx.clientCover.findMany({
      where: { clientId, status: { in: ['PENDING', 'ACTIVE'] } },
      select: { id: true, status: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    for (const { id, status } of live) {
      if (status === 'PENDING') {
        await tx.clientCover.updateMany({
          where: { id, status: 'PENDING' },
          data: { status: 'CANCELLED' },
        });
      } else {
        await this.end(tx, id, 'CANCELLED');
      }
    }
  }

  /**
   * The runner's tick: hands back every client whose cover ended before today and starts every cover whose first
   * day has come. Safe to run twice (each step claims its row with a guarded update).
   */
  async processDue(now: Date = new Date()): Promise<number> {
    const today = toDbDate(indiaDay(now));
    const ending = await this.prisma.clientCover.findMany({
      where: { status: 'ACTIVE', endsOn: { lt: today } },
      select: { id: true, clientId: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    const starting = await this.prisma.clientCover.findMany({
      where: { status: 'PENDING', startsOn: { lte: today } },
      select: { id: true, clientId: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    let done = 0;
    for (const { id, clientId } of ending) {
      if (await this.tick(id, clientId, (tx) => this.end(tx, id, 'ENDED')))
        done += 1;
    }
    for (const { id, clientId } of starting) {
      if (await this.tick(id, clientId, (tx) => this.start(tx, id))) done += 1;
    }
    return done;
  }

  /** One due row in its own transaction: a row that throws (e.g. its record was archived) is logged and skipped, never blocking the rest. */
  private async tick(
    id: string,
    clientId: string,
    step: (tx: Tx) => Promise<void>,
  ): Promise<boolean> {
    try {
      await this.prisma.$transaction(async (tx) => {
        await lockClient(tx, clientId);
        await step(tx);
      });
      return true;
    } catch (error) {
      this.logger.error(
        `Cover ${id} could not be processed: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
      return false;
    }
  }

  /**
   * PENDING to ACTIVE: the covering person runs the client. A cover that cannot run any more (the client was archived or
   * changed hands since, or the covering person can no longer run clients) is cancelled.
   */
  private async start(tx: Tx, id: string): Promise<void> {
    const { count } = await tx.clientCover.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: 'ACTIVE' },
    });
    if (count === 0) return;
    const cover = await this.moment(tx, id);
    if (
      cover.client.archivedAt ||
      cover.client.managerId !== cover.fromUser.id ||
      !mayRunClients(cover.toUser)
    ) {
      await tx.clientCover.update({
        where: { id },
        data: { status: 'CANCELLED' },
      });
      return;
    }
    await this.handTo(tx, cover, cover.toUser.id);
    await notifyCover(tx, { id, ...cover }, this.subject(cover), 'started');
    await moveLeadsToCover(tx, this.leadCover(id, cover));
  }

  /** ACTIVE to `final`: hands the client back if the covering person still runs it and the manager still may. */
  private async end(
    tx: Tx,
    id: string,
    final: 'ENDED' | 'CANCELLED',
  ): Promise<void> {
    const { count } = await tx.clientCover.updateMany({
      where: { id, status: 'ACTIVE' },
      data: { status: final },
    });
    if (count === 0) return;
    const cover = await this.moment(tx, id);
    if (
      cover.client.managerId === cover.toUser.id &&
      mayRunClients(cover.fromUser)
    ) {
      await this.handTo(tx, cover, cover.fromUser.id);
    }
    await notifyCover(tx, { id, ...cover }, this.subject(cover), 'ended');
    await returnLeadsFromCover(
      tx,
      this.leadCover(id, cover),
      cover.fromUser.archivedAt === null,
    );
  }

  /** The cover as the prospect and inquiry moves need it (T-2156, D-22156). */
  private leadCover(
    id: string,
    cover: Awaited<ReturnType<ClientCoversService['moment']>>,
  ): LeadCover {
    return {
      id,
      agencyId: cover.client.agencyId,
      clientId: cover.client.id,
      fromUser: cover.fromUser,
      toUser: cover.toUser,
      endsOn: cover.endsOn,
      createdById: cover.createdById,
    };
  }

  private moment(tx: Tx, id: string) {
    const person = {
      select: { id: true, name: true, role: true, archivedAt: true },
    } as const;
    return tx.clientCover.findUniqueOrThrow({
      where: { id },
      select: {
        endsOn: true,
        createdById: true,
        fromUser: person,
        toUser: person,
        client: {
          select: {
            id: true,
            agencyId: true,
            name: true,
            managerId: true,
            status: true,
            contractStartsOn: true,
            contractEndsOn: true,
            archivedAt: true,
          },
        },
      },
    });
  }

  /** Sets the client's manager and writes the `client_changes` row (status and contract dates unchanged). */
  private async handTo(
    tx: Tx,
    cover: Awaited<ReturnType<ClientCoversService['moment']>>,
    managerId: string,
  ): Promise<void> {
    const { client } = cover;
    await tx.client.update({
      where: { id: client.id },
      data: { managerId },
    });
    await tx.clientChange.create({
      data: {
        clientId: client.id,
        fromManagerId: client.managerId,
        toManagerId: managerId,
        fromStatus: client.status,
        toStatus: client.status,
        fromContractStartsOn: client.contractStartsOn,
        toContractStartsOn: client.contractStartsOn,
        fromContractEndsOn: client.contractEndsOn,
        toContractEndsOn: client.contractEndsOn,
        changedById: cover.createdById,
      },
    });
  }

  private subject(cover: Awaited<ReturnType<ClientCoversService['moment']>>) {
    return {
      kind: 'CLIENT_COVER' as const,
      name: cover.client.name,
      clientId: cover.client.id,
    };
  }

  private async one(id: string): Promise<ClientCoverResponse> {
    return toResponse(
      await this.prisma.clientCover.findUniqueOrThrow({
        where: { id },
        select: COVER_SELECT,
      }),
    );
  }
}
