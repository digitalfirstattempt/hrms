import { Injectable, NotFoundException } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { clientContactScope, clientScope } from '../common/data-scope.js';
import type { PaginationQuery } from '../common/pagination.query.js';
import { pageArgs } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  ClientContactPage,
  ClientContactResponse,
} from './dto/client-contact.response.js';
import type { CreateClientContactDto } from './dto/create-client-contact.dto.js';
import type { UpdateClientContactDto } from './dto/update-client-contact.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId'>;

const CONTACT_SELECT = {
  id: true,
  clientId: true,
  name: true,
  designation: true,
  email: true,
  phone: true,
  isPrimary: true,
  archivedAt: true,
  archivedBy: { select: { id: true, name: true } },
} satisfies Prisma.ClientContactSelect;

type ContactRow = Prisma.ClientContactGetPayload<{
  select: typeof CONTACT_SELECT;
}>;

const CLIENT_NOT_FOUND = 'This client was not found.';
const CONTACT_NOT_FOUND = 'This contact was not found.';

/** Clears `isPrimary` on the client's active contacts, before one of them becomes primary. */
function clearPrimary(tx: Prisma.TransactionClient, clientId: string) {
  return tx.clientContact.updateMany({
    where: { clientId, isPrimary: true, archivedAt: null },
    data: { isPrimary: false },
  });
}

/**
 * Locks the client's row so contact writes on one client run one at a time. Two make-primary calls
 * at once would otherwise both clear, then both write, and leave two primaries (READ COMMITTED).
 * The client is also re-checked here: archived in between is a 404. Prisma can't express
 * FOR UPDATE.
 */
async function lockClient(tx: Prisma.TransactionClient, clientId: string) {
  const [locked] = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "clients"
    WHERE "id" = ${clientId} AND "archivedAt" IS NULL
    FOR UPDATE`;
  if (!locked) throw new NotFoundException(CLIENT_NOT_FOUND);
}

function toResponse(row: ContactRow): ClientContactResponse {
  return { ...row, archivedAt: row.archivedAt?.toISOString() ?? null };
}

/**
 * People at a client (T-202). They follow their client's scope (`clientContactScope`). A client
 * has at most one active primary contact: making one primary clears the others in the same
 * transaction, under a `FOR UPDATE` lock on the client row, and a partial unique index backs it up
 * (D-012).
 */
@Injectable()
export class ClientContactsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Active contacts of a client in scope, primary first. */
  async list(
    caller: Caller,
    clientId: string,
    query: PaginationQuery,
  ): Promise<ClientContactPage> {
    await this.visibleClient(caller, clientId, false);
    const filters: Prisma.ClientContactWhereInput[] = [
      clientContactScope(caller),
      { clientId, archivedAt: null },
    ];
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({
        OR: [
          { name: contains },
          { designation: contains },
          { email: contains },
          { phone: contains },
        ],
      });
    }
    const where: Prisma.ClientContactWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientContact.findMany({
        where,
        select: CONTACT_SELECT,
        orderBy: [{ isPrimary: 'desc' }, { name: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.clientContact.count({ where }),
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
    dto: CreateClientContactDto,
  ): Promise<ClientContactResponse> {
    await this.visibleClient(caller, clientId, true);
    const row = await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      // The scope check above ran before the lock; the client may have moved to another manager.
      await this.visibleClient(caller, clientId, true, tx);
      if (dto.isPrimary) await clearPrimary(tx, clientId);
      return tx.clientContact.create({
        data: { ...dto, clientId },
        select: CONTACT_SELECT,
      });
    });
    return toResponse(row);
  }

  async update(
    caller: Caller,
    clientId: string,
    id: string,
    dto: UpdateClientContactDto,
  ): Promise<ClientContactResponse> {
    await this.editable(caller, clientId, id);
    const row = await this.prisma.$transaction(async (tx) => {
      await lockClient(tx, clientId);
      // Read again under the lock: the contact may have been archived, or the client moved out
      // of the caller's scope, since the check above.
      await this.editable(caller, clientId, id, tx);
      if (dto.isPrimary) await clearPrimary(tx, clientId);
      return tx.clientContact.update({
        where: { id },
        data: dto,
        select: CONTACT_SELECT,
      });
    });
    return toResponse(row);
  }

  /** Archives a contact (never deletes). An archived primary is no longer the primary. */
  async archive(
    caller: Caller,
    clientId: string,
    id: string,
  ): Promise<ClientContactResponse> {
    await this.editable(caller, clientId, id);
    const row = await this.prisma.$transaction(async (tx) => {
      // Same lock as the writes above, so an archive can't land between an update's check and its
      // write and leave an archived primary.
      await lockClient(tx, clientId);
      await this.editable(caller, clientId, id, tx);
      return tx.clientContact.update({
        where: { id },
        // Who archived it is written with the time (T-461, D-922).
        data: {
          archivedAt: new Date(),
          archivedById: caller.id,
          isPrimary: false,
        },
        select: CONTACT_SELECT,
      });
    });
    return toResponse(row);
  }

  /** 404 unless the client is in scope (and, for writes, not archived). */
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
          clientScope(caller),
          forWrite ? { archivedAt: null } : {},
        ],
      },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(CLIENT_NOT_FOUND);
  }

  /** An active contact of an active client in scope, or 404. */
  private async editable(
    caller: Caller,
    clientId: string,
    id: string,
    db: Pick<Prisma.TransactionClient, 'clientContact'> = this.prisma,
  ) {
    const row = await db.clientContact.findFirst({
      where: {
        AND: [
          { id, clientId, archivedAt: null },
          { client: { archivedAt: null } },
          clientContactScope(caller),
        ],
      },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(CONTACT_NOT_FOUND);
  }
}
