import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isOwner, MANAGEMENT_ROLES, type ClientStatus } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { clientScope } from '../common/data-scope.js';
import { fromDbDate, toDbDate } from '../common/date-only.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ClientChangePage } from './dto/client-change.response.js';
import type { ClientPage, ClientResponse } from './dto/client.response.js';
import type { CreateClientDto } from './dto/create-client.dto.js';
import type { ClientSort, ListClientsQuery } from './dto/list-clients.query.js';
import type { UpdateClientDto } from './dto/update-client.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId'>;

/** The fields of `ClientResponse` (`primaryContact` is the one active primary contact). */
const CLIENT_SELECT = {
  id: true,
  code: true,
  name: true,
  status: true,
  industry: true,
  gstin: true,
  address: true,
  city: true,
  state: true,
  billingDays: true,
  feeModel: true,
  feePaise: true,
  targetJoinings: true,
  closingDate: true,
  manager: { select: { id: true, name: true } },
  contacts: {
    where: { isPrimary: true, archivedAt: null },
    select: { id: true, name: true, email: true, phone: true },
    orderBy: { createdAt: 'asc' },
    take: 1,
  },
  archivedAt: true,
  archivedBy: { select: { id: true, name: true } },
  createdAt: true,
} satisfies Prisma.ClientSelect;

type ClientRow = Prisma.ClientGetPayload<{ select: typeof CLIENT_SELECT }>;

const ORDER_BY: Record<ClientSort, Prisma.ClientOrderByWithRelationInput> = {
  name: { name: 'asc' },
  '-name': { name: 'desc' },
  code: { code: 'asc' },
  '-code': { code: 'desc' },
  createdAt: { createdAt: 'asc' },
  '-createdAt': { createdAt: 'desc' },
};

const NOT_FOUND = 'This client was not found.';
const CHANGED =
  'This client was changed by someone else. Reload and try again.';

/** A person on a change row, the shape of `ClientManager`. */
const PERSON = { select: { id: true, name: true } } as const;

/** `CLI-0001`, `cli 12`, `0001` or `12` → the code number; anything else → `null`. */
export function parseClientCode(q: string): number | null {
  const match = /^(?:CLI[-\s]?)?(\d{1,9})$/i.exec(q);
  return match ? Number(match[1]) : null;
}

/**
 * The manager to store, as decided by the caller's role (D-016, amended in T-207): the Owner
 * names any active Manager or themselves, and runs the client themselves when they name no one
 * on create; a Manager runs their own clients and may not name someone else. `requested` is the
 * body's `managerId` (`undefined` when absent); `current` is the stored one on update.
 */
export function managerIdFor(
  caller: Caller,
  requested: string | undefined,
  current?: string,
): string {
  if (isOwner(caller.role)) return requested ?? current ?? caller.id;
  if (requested !== undefined && requested !== caller.id) {
    throw new ForbiddenException(
      'Only the Owner can give a client to another manager.',
    );
  }
  return caller.id;
}

function toResponse(row: ClientRow): ClientResponse {
  const { contacts, closingDate, archivedAt, createdAt, ...fields } = row;
  return {
    ...fields,
    closingDate: fromDbDate(closingDate),
    primaryContact: contacts[0] ?? null,
    archivedAt: archivedAt?.toISOString() ?? null,
    createdAt: createdAt.toISOString(),
  };
}

@Injectable()
export class ClientsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Active clients in the caller's scope. */
  async list(caller: Caller, query: ListClientsQuery): Promise<ClientPage> {
    const filters: Prisma.ClientWhereInput[] = [
      clientScope(caller),
      { archivedAt: null },
    ];
    if (query.status) filters.push({ status: query.status });
    if (query.managerId) filters.push({ managerId: query.managerId });
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      const match: Prisma.ClientWhereInput[] = [
        { name: contains },
        { industry: contains },
        { city: contains },
        { gstin: contains },
      ];
      const code = parseClientCode(query.q);
      if (code !== null) match.push({ code });
      filters.push({ OR: match });
    }
    const where: Prisma.ClientWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.client.findMany({
        where,
        select: CLIENT_SELECT,
        orderBy: [ORDER_BY[query.sort], { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.client.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** One client in scope, archived or not (so links to it keep working). */
  async findOne(caller: Caller, id: string): Promise<ClientResponse> {
    const row = await this.prisma.client.findFirst({
      where: { AND: [{ id }, clientScope(caller)] },
      select: CLIENT_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return toResponse(row);
  }

  async create(caller: Caller, dto: CreateClientDto): Promise<ClientResponse> {
    const managerId = managerIdFor(caller, dto.managerId);
    await this.assertActiveManager(managerId);
    const { closingDate, ...fields } = dto;
    // The first change row (null -> manager and status) is written with the client (D-062).
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.client.create({
        data: {
          ...fields,
          managerId,
          createdById: caller.id,
          closingDate: toDbDate(closingDate),
        },
        select: CLIENT_SELECT,
      });
      await tx.clientChange.create({
        data: {
          clientId: created.id,
          toManagerId: managerId,
          toStatus: created.status,
          changedById: caller.id,
        },
      });
      return created;
    });
    return toResponse(row);
  }

  async update(
    caller: Caller,
    id: string,
    dto: UpdateClientDto,
  ): Promise<ClientResponse> {
    const current = await this.editable(caller, id);
    const managerId = managerIdFor(caller, dto.managerId, current.managerId);
    if (managerId !== current.managerId) {
      await this.assertActiveManager(managerId);
    }
    const { closingDate, ...fields } = dto;
    const row = await this.prisma.$transaction(async (tx) => {
      // Row lock: Prisma can't express FOR UPDATE. Two edits at once would otherwise both log
      // the same `from` (the same reason as `EmployeesService.setSalary`).
      const [before] = await tx.$queryRaw<
        { managerId: string; status: ClientStatus }[]
      >`
        SELECT "managerId", "status" FROM "clients"
        WHERE "id" = ${id} AND "archivedAt" IS NULL
        FOR UPDATE`;
      if (!before) throw new NotFoundException(NOT_FOUND);
      // The scope check in `editable` ran before this lock. If the Owner moved the client in
      // between, this edit (a Manager's, say) is no longer allowed and must not write back the
      // manager it read (the pattern of `EmployeesService.lockUnchanged`). The Owner's right to
      // edit never depends on the manager, so an Owner edit that names no manager (a status-only
      // PATCH, say) is allowed behind a reassignment: it writes no manager and logs the locked
      // one (T-462). A named manager, or any non-Owner caller, still depends on what was read.
      const dependsOnManager =
        !isOwner(caller.role) || dto.managerId !== undefined;
      if (dependsOnManager && before.managerId !== current.managerId) {
        throw new ConflictException(CHANGED);
      }
      const updated = await tx.client.update({
        where: { id },
        data: {
          ...fields,
          // Left out when the body names no manager, so an edit that runs behind another
          // edit's lock can't write back the manager it read before waiting.
          managerId: dto.managerId === undefined ? undefined : managerId,
          closingDate: toDbDate(closingDate),
        },
        select: CLIENT_SELECT,
      });
      // Only a different manager or status is a change worth a row (D-062).
      if (
        updated.manager.id !== before.managerId ||
        updated.status !== before.status
      ) {
        await tx.clientChange.create({
          data: {
            clientId: id,
            fromManagerId: before.managerId,
            toManagerId: updated.manager.id,
            fromStatus: before.status,
            toStatus: updated.status,
            changedById: caller.id,
          },
        });
      }
      return updated;
    });
    return toResponse(row);
  }

  /** The manager and status log of one client in scope, newest first, paginated (D-062). */
  async changes(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<ClientChangePage> {
    const client = await this.prisma.client.findFirst({
      where: { AND: [{ id }, clientScope(caller)] },
      select: { id: true },
    });
    if (!client) throw new NotFoundException(NOT_FOUND);
    const where: Prisma.ClientChangeWhereInput = { clientId: id };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientChange.findMany({
        where,
        select: {
          id: true,
          fromManager: PERSON,
          toManager: PERSON,
          fromStatus: true,
          toStatus: true,
          changedBy: PERSON,
          createdAt: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.clientChange.count({ where }),
    ]);
    return {
      items: rows.map(({ createdAt, ...row }) => ({
        ...row,
        createdAt: createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Archives a client (never deletes), recording who did it in the same write (T-461, D-068).
   * Its contacts stay as they are. Archived in between (a second archive at once) is a 404, so
   * the first archive's time and person are never overwritten.
   */
  async archive(caller: Caller, id: string): Promise<ClientResponse> {
    await this.editable(caller, id);
    const { count } = await this.prisma.client.updateMany({
      where: { id, archivedAt: null },
      data: { archivedAt: new Date(), archivedById: caller.id },
    });
    if (count === 0) throw new NotFoundException(NOT_FOUND);
    const row = await this.prisma.client.findUniqueOrThrow({
      where: { id },
      select: CLIENT_SELECT,
    });
    return toResponse(row);
  }

  /** An active client in the caller's scope, or 404. Writes start here. */
  private async editable(caller: Caller, id: string) {
    const row = await this.prisma.client.findFirst({
      where: { AND: [{ id }, { archivedAt: null }, clientScope(caller)] },
      select: { id: true, managerId: true },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return row;
  }

  /** A client is run by an active Manager or the Owner (D-016). */
  private async assertActiveManager(id: string) {
    const manager = await this.prisma.user.findFirst({
      where: { id, role: { in: [...MANAGEMENT_ROLES] }, archivedAt: null },
      select: { id: true },
    });
    if (!manager) {
      throw new BadRequestException(
        'Choose an active manager or the Owner to run this client.',
      );
    }
  }
}
