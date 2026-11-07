import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  clientEscalationScope,
  escalationClientScope,
} from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  ClientEscalationPage,
  ClientEscalationResponse,
} from './dto/client-escalation.response.js';
import type { ListClientEscalationsQuery } from './dto/list-client-escalations.query.js';
import type { RaiseClientEscalationDto } from './dto/raise-client-escalation.dto.js';
import type { ResolveClientEscalationDto } from './dto/resolve-client-escalation.dto.js';
import { CLIENT_NOT_FOUND, lockClient } from './lock-client.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

const WHO = { select: { id: true, name: true } } as const;

const ESCALATION_SELECT = {
  id: true,
  status: true,
  note: true,
  createdAt: true,
  resolutionNote: true,
  resolvedAt: true,
  client: { select: { id: true, code: true, name: true } },
  raisedBy: WHO,
  resolvedBy: WHO,
} satisfies Prisma.ClientEscalationSelect;

type EscalationRow = Prisma.ClientEscalationGetPayload<{
  select: typeof ESCALATION_SELECT;
}>;

const ESCALATION_NOT_FOUND = 'This escalation was not found.';
const ALREADY_RESOLVED = 'This escalation is already resolved.';

function toResponse(row: EscalationRow): ClientEscalationResponse {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
  };
}

/**
 * Client escalations (T-784, F-078, D-115): an issue at a client that needs immediate attention,
 * raised with a note and resolved once with a note. Owner and Manager only; a Manager acts on the
 * clients they run (`clientEscalationScope`). Every step writes a `client_escalation_changes` row in
 * the same transaction, under the client's row lock (so a reassignment or archive in between is
 * seen). Raising and resolving need an active client; reading one still works for an archived client.
 */
@Injectable()
export class ClientEscalationsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Escalations of every client in scope, open ones first, then newest first. Clients that are archived are left out. */
  listAll(
    caller: Caller,
    query: ListClientEscalationsQuery,
  ): Promise<ClientEscalationPage> {
    return this.page(caller, query, { client: { archivedAt: null } });
  }

  /** One client's escalations, open ones first, then newest first. 404 when the client is not in the caller's scope. */
  async listForClient(
    caller: Caller,
    clientId: string,
    query: ListClientEscalationsQuery,
  ): Promise<ClientEscalationPage> {
    await this.visibleClient(caller, clientId, false);
    return this.page(caller, query, { clientId });
  }

  async raise(
    caller: Caller,
    clientId: string,
    dto: RaiseClientEscalationDto,
  ): Promise<ClientEscalationResponse> {
    await this.visibleClient(caller, clientId, true);
    const row = await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      // The check above ran before the lock; the client may have moved to another manager since.
      await this.visibleClient(caller, clientId, true, tx);
      return tx.clientEscalation.create({
        data: {
          clientId,
          note: dto.note,
          raisedById: caller.id,
          changes: {
            create: {
              fromStatus: null,
              toStatus: 'OPEN',
              note: dto.note,
              changedById: caller.id,
            },
          },
        },
        select: ESCALATION_SELECT,
      });
    });
    return toResponse(row);
  }

  async resolve(
    caller: Caller,
    clientId: string,
    id: string,
    dto: ResolveClientEscalationDto,
  ): Promise<ClientEscalationResponse> {
    await this.editable(caller, clientId, id);
    const row = await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      await this.editable(caller, clientId, id, tx);
      // Only an OPEN row moves: a second resolve (two calls at once) matches none and is a 409.
      const { count } = await tx.clientEscalation.updateMany({
        where: { id, clientId, status: 'OPEN' },
        data: {
          status: 'RESOLVED',
          resolutionNote: dto.note,
          resolvedById: caller.id,
          resolvedAt: new Date(),
        },
      });
      if (count === 0) throw new ConflictException(ALREADY_RESOLVED);
      await tx.clientEscalationChange.create({
        data: {
          escalationId: id,
          fromStatus: 'OPEN',
          toStatus: 'RESOLVED',
          note: dto.note,
          changedById: caller.id,
        },
      });
      return tx.clientEscalation.findUniqueOrThrow({
        where: { id },
        select: ESCALATION_SELECT,
      });
    });
    return toResponse(row);
  }

  private async page(
    caller: Caller,
    query: ListClientEscalationsQuery,
    filter: Prisma.ClientEscalationWhereInput,
  ): Promise<ClientEscalationPage> {
    const where: Prisma.ClientEscalationWhereInput = {
      AND: [
        clientEscalationScope(caller),
        filter,
        query.status ? { status: query.status } : {},
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientEscalation.findMany({
        where,
        select: ESCALATION_SELECT,
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.clientEscalation.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** 404 unless the client is in the caller's escalation scope (and, for writes, not archived). */
  private async visibleClient(
    caller: Caller,
    clientId: string,
    forWrite: boolean,
    db: Pick<Prisma.TransactionClient, 'client'> = this.prisma,
  ) {
    const row = await db.client.findFirst({
      where: {
        AND: [
          { id: clientId },
          escalationClientScope(caller),
          forWrite ? { archivedAt: null } : {},
        ],
      },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(CLIENT_NOT_FOUND);
  }

  /** An escalation of an active client in scope, or 404. */
  private async editable(
    caller: Caller,
    clientId: string,
    id: string,
    db: Pick<Prisma.TransactionClient, 'clientEscalation'> = this.prisma,
  ) {
    const row = await db.clientEscalation.findFirst({
      where: {
        AND: [
          { id, clientId },
          { client: { archivedAt: null } },
          clientEscalationScope(caller),
        ],
      },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(ESCALATION_NOT_FOUND);
  }
}
