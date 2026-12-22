import { canManage, isOwner, normalizePhone } from '@fa/shared';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { ClientsService } from '../clients/clients.service.js';
import { clientProspectScope } from '../common/data-scope.js';
import { fromDbDate, toDbDate } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  ClientProspectPage,
  ClientProspectResponse,
} from './dto/client-prospect.response.js';
import type { CreateClientProspectDto } from './dto/create-client-prospect.dto.js';
import type { ListClientProspectsQuery } from './dto/list-client-prospects.query.js';
import type { MoveClientProspectDto } from './dto/move-client-prospect.dto.js';
import type { UpdateClientProspectDto } from './dto/update-client-prospect.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

const NOT_FOUND = 'This prospect was not found.';

/** The fields copied to the client at conversion; they freeze once the prospect is a client. */
const CLIENT_IDENTITY_FIELDS = [
  'company',
  'industry',
  'location',
  'clientType',
] as const;

/** The fields of `ClientProspectResponse`. */
const PROSPECT_SELECT = {
  id: true,
  company: true,
  contactName: true,
  email: true,
  phone: true,
  industry: true,
  location: true,
  source: true,
  notes: true,
  clientType: true,
  proposedPayoutBp: true,
  replacementRemarks: true,
  proposalDirection: true,
  followUpDate: true,
  stage: true,
  lostReason: true,
  owner: { select: PERSON_SELECT },
  inquiryId: true,
  clientId: true,
  convertedAt: true,
  createdAt: true,
  archivedAt: true,
} satisfies Prisma.ClientProspectSelect;

type ProspectRow = Prisma.ClientProspectGetPayload<{
  select: typeof PROSPECT_SELECT;
}>;

export function toProspectResponse(row: ProspectRow): ClientProspectResponse {
  return {
    ...row,
    followUpDate: fromDbDate(row.followUpDate),
    convertedAt: row.convertedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

export { PROSPECT_SELECT };

/** The `q` filter: the company, contact or email contains the text (ignoring case). */
export function prospectSearch(q: string): Prisma.ClientProspectWhereInput {
  const contains = { contains: q, mode: 'insensitive' } as const;
  const or: Prisma.ClientProspectWhereInput[] = [
    { company: contains },
    { contactName: contains },
    { email: contains },
  ];
  const digits = normalizePhone(q) ?? q.replace(/\D/g, '');
  if (digits.length >= 3 && /^[\d\s()+.-]+$/.test(q)) {
    or.push({ phone: { contains: digits } });
  }
  return { OR: or };
}

/**
 * Client prospects (T-1641, D-1641, FLOW-008): a company the agency hopes to win. Every read and
 * write is limited to `clientProspectScope` (the Owner all, a Manager their own; out of scope = 404);
 * writes also to prospects that are not archived. A stage move writes a `client_prospect_changes`
 * row in the same transaction. A won prospect becomes a client once, through `ClientsService.create`.
 */
@Injectable()
export class ClientProspectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clients: ClientsService,
  ) {}

  async list(
    caller: Caller,
    query: ListClientProspectsQuery,
  ): Promise<ClientProspectPage> {
    const filters: Prisma.ClientProspectWhereInput[] = [
      clientProspectScope(caller),
      { archivedAt: null },
    ];
    if (query.stage) filters.push({ stage: query.stage });
    if (query.source) filters.push({ source: query.source });
    if (query.q) filters.push(prospectSearch(query.q));
    const where: Prisma.ClientProspectWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientProspect.findMany({
        where,
        select: PROSPECT_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.clientProspect.count({ where }),
    ]);
    return {
      items: rows.map(toProspectResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async findOne(caller: Caller, id: string): Promise<ClientProspectResponse> {
    const row = await this.prisma.clientProspect.findFirst({
      where: { AND: [{ id }, clientProspectScope(caller)] },
      select: PROSPECT_SELECT,
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return toProspectResponse(row);
  }

  /** Adds a prospect at New, owned by the caller, with its first stage row. */
  async create(
    caller: Caller,
    dto: CreateClientProspectDto,
  ): Promise<ClientProspectResponse> {
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.clientProspect.create({
        data: {
          ...dto,
          followUpDate: toDbDate(dto.followUpDate),
          ownerId: caller.id,
          agencyId: caller.agencyId,
        },
        select: PROSPECT_SELECT,
      });
      await tx.clientProspectChange.create({
        data: {
          prospectId: created.id,
          toStage: created.stage,
          changedById: caller.id,
        },
      });
      return created;
    });
    return toProspectResponse(row);
  }

  async update(
    caller: Caller,
    id: string,
    dto: UpdateClientProspectDto,
  ): Promise<ClientProspectResponse> {
    const current = await this.findActive(caller, id);
    // The client made at conversion does not follow the prospect, so its identity stays as converted.
    if (
      current.clientId &&
      CLIENT_IDENTITY_FIELDS.some((field) => dto[field] !== undefined)
    ) {
      throw new ConflictException(
        'This prospect is already a client, so its company details cannot change here.',
      );
    }
    const { count } = await this.prisma.clientProspect.updateMany({
      where: { id, archivedAt: null },
      data: { ...dto, followUpDate: toDbDate(dto.followUpDate) },
    });
    if (count === 0) throw new NotFoundException(NOT_FOUND);
    return this.findOne(caller, id);
  }

  /** Archives a prospect (never deletes). A second archive is a 404, so the first time stands. */
  async archive(caller: Caller, id: string): Promise<ClientProspectResponse> {
    await this.findActive(caller, id);
    const { count } = await this.prisma.clientProspect.updateMany({
      where: { id, archivedAt: null },
      data: { archivedAt: new Date() },
    });
    if (count === 0) throw new NotFoundException(NOT_FOUND);
    return this.findOne(caller, id);
  }

  /**
   * Moves a prospect to another stage. Lost needs a reason (400), and a prospect that is already a
   * client stays Won (409). The move is a guarded `updateMany` on the stage read, so two moves at
   * once never both log the same `from` (a lost race is 409).
   */
  async move(
    caller: Caller,
    id: string,
    dto: MoveClientProspectDto,
  ): Promise<ClientProspectResponse> {
    const current = await this.findActive(caller, id);
    if (current.stage === dto.stage) {
      throw new BadRequestException('The prospect is already at this stage.');
    }
    if (current.clientId) {
      throw new ConflictException(
        'This prospect is already a client, so its stage stays Won.',
      );
    }
    if (dto.stage === 'LOST' && !dto.lostReason) {
      throw new BadRequestException('Say why the prospect was lost.');
    }
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.clientProspect.updateMany({
        where: {
          id,
          archivedAt: null,
          clientId: null,
          stage: current.stage,
        },
        data: {
          stage: dto.stage,
          lostReason: dto.stage === 'LOST' ? (dto.lostReason ?? null) : null,
        },
      });
      if (count === 0) {
        throw new ConflictException(
          'The prospect changed meanwhile. Reload and try again.',
        );
      }
      await tx.clientProspectChange.create({
        data: {
          prospectId: id,
          fromStage: current.stage,
          toStage: dto.stage,
          changedById: caller.id,
        },
      });
    });
    return this.findOne(caller, id);
  }

  /**
   * Turns a Won prospect into a client, once. The client is made by `ClientsService.create` in the
   * same transaction (its manager is the prospect's owner when that is a Manager or the Owner, named by
   * the Owner and implied for a Manager; otherwise the converting person), then the prospect is linked with a guarded `updateMany` (a second convert is 409).
   */
  async convert(
    caller: Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>,
    id: string,
  ): Promise<ClientProspectResponse> {
    const prospect = await this.findActive(caller, id);
    if (prospect.stage !== 'WON') {
      throw new BadRequestException(
        'Move the prospect to Won before making it a client.',
      );
    }
    if (prospect.clientId) {
      throw new ConflictException('This prospect is already a client.');
    }
    await this.prisma.$transaction(async (tx) => {
      const client = await this.clients.create(
        caller,
        {
          name: prospect.company,
          industry: prospect.industry,
          city: prospect.location,
          ...(prospect.clientType ? { serviceType: prospect.clientType } : {}),
          // A prospect a TL or Recruiter works (a routed inquiry, D-2250) gets the converting manager.
          ...(isOwner(caller.role) && canManage(prospect.owner.role)
            ? { managerId: prospect.ownerId }
            : {}),
        },
        tx,
      );
      // The person we spoke to becomes the client's primary contact, as an approved onboarding does (T-2507).
      if (prospect.contactName) {
        await tx.clientContact.create({
          data: {
            clientId: client.id,
            name: prospect.contactName,
            email: prospect.email,
            phone: prospect.phone,
            isPrimary: true,
          },
        });
      }
      const { count } = await tx.clientProspect.updateMany({
        where: { id, archivedAt: null, clientId: null, stage: 'WON' },
        data: { clientId: client.id, convertedAt: new Date() },
      });
      if (count === 0) {
        throw new ConflictException('This prospect is already a client.');
      }
    });
    return this.findOne(caller, id);
  }

  private async findActive(caller: Caller, id: string) {
    const row = await this.prisma.clientProspect.findFirst({
      where: {
        AND: [{ id }, clientProspectScope(caller), { archivedAt: null }],
      },
      select: {
        id: true,
        stage: true,
        clientId: true,
        ownerId: true,
        company: true,
        industry: true,
        location: true,
        clientType: true,
        contactName: true,
        email: true,
        phone: true,
        owner: { select: { role: true } },
      },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return row;
  }
}
