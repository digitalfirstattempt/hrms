import { INQUIRY_SOURCES, type InquirySource } from '@fa/shared';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
import { clientInquiryScope, clientScope } from '../common/data-scope.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  ClientInquiryPage,
  ClientInquiryResponse,
} from './dto/client-inquiry.response.js';
import type { CreateClientInquiryDto } from './dto/create-client-inquiry.dto.js';
import type {
  InquiryClientRoutePage,
  InquiryRoutesResponse,
} from './dto/inquiry-route.dto.js';
import type { ListClientProspectsQuery } from './dto/list-client-prospects.query.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

const INQUIRY_SELECT = {
  id: true,
  source: true,
  name: true,
  company: true,
  email: true,
  phone: true,
  message: true,
  client: { select: { id: true, name: true } },
  assignee: { select: PERSON_SELECT },
  prospect: { select: { id: true } },
  createdAt: true,
} satisfies Prisma.ClientInquirySelect;

type InquiryRow = Prisma.ClientInquiryGetPayload<{
  select: typeof INQUIRY_SELECT;
}>;

function toResponse(row: InquiryRow): ClientInquiryResponse {
  const { prospect, ...rest } = row;
  return {
    ...rest,
    prospectId: prospect?.id ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Client inquiries and their routing (T-1641, D-1641, FLOW-009, FLOW-010). An inquiry is kept as
 * received and goes straight to the person a rule names (the named client's, then the source's; T-1693,
 * D-2250): no random spread, no approval. With no rule it goes to the agency's Owner. Each inquiry opens a prospect at New owned by that
 * person, in the same transaction. Rules are set by the Owner or a Manager.
 */
@Injectable()
export class ClientInquiriesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    query: Pick<ListClientProspectsQuery, 'page' | 'pageSize' | 'q' | 'source'>,
  ): Promise<ClientInquiryPage> {
    const filters: Prisma.ClientInquiryWhereInput[] = [
      clientInquiryScope(caller),
    ];
    if (query.source) filters.push({ source: query.source });
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({
        OR: [
          { name: contains },
          { company: contains },
          { email: contains },
          { message: contains },
        ],
      });
    }
    const where: Prisma.ClientInquiryWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientInquiry.findMany({
        where,
        select: INQUIRY_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.clientInquiry.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Stores the inquiry, routes it by its source's rule and opens its prospect. */
  async create(
    caller: Caller,
    dto: CreateClientInquiryDto,
  ): Promise<ClientInquiryResponse> {
    if (dto.clientId) await this.clientInScope(caller, dto.clientId, 400);
    const assigneeId = await this.assigneeFor(
      caller,
      dto.source,
      dto.clientId ?? null,
    );
    const row = await this.prisma.$transaction(async (tx) => {
      const inquiry = await tx.clientInquiry.create({
        data: {
          ...dto,
          clientId: dto.clientId ?? null,
          agencyId: caller.agencyId,
          assigneeId,
        },
        select: { id: true },
      });
      const prospect = await tx.clientProspect.create({
        data: {
          agencyId: caller.agencyId,
          company: dto.company ?? dto.name,
          contactName: dto.name,
          email: dto.email,
          phone: dto.phone,
          source: dto.source,
          notes: dto.message,
          ownerId: assigneeId,
          inquiryId: inquiry.id,
        },
        select: { id: true },
      });
      await tx.clientProspectChange.create({
        data: {
          prospectId: prospect.id,
          toStage: 'NEW',
          changedById: caller.id,
        },
      });
      return tx.clientInquiry.findUniqueOrThrow({
        where: { id: inquiry.id },
        select: INQUIRY_SELECT,
      });
    });
    return toResponse(row);
  }

  /** One row per source, with the person its rule names (null = no rule, the Owner gets them). */
  async routes(caller: Caller): Promise<InquiryRoutesResponse> {
    const rules = await this.prisma.clientInquiryRoute.findMany({
      where: { agencyId: caller.agencyId, source: { not: null } },
      select: { source: true, assignee: { select: PERSON_SELECT } },
    });
    return {
      items: INQUIRY_SOURCES.map((source) => ({
        source,
        assignee: rules.find((r) => r.source === source)?.assignee ?? null,
      })),
    };
  }

  /** Sets the rule of a source. The person must be an active employee of the agency (400; T-1693, D-2250). */
  async setRoute(
    caller: Caller,
    source: InquirySource,
    assigneeId: string,
  ): Promise<InquiryRoutesResponse> {
    await this.assertAssignable(caller, assigneeId);
    await this.prisma.clientInquiryRoute.upsert({
      where: { agencyId_source: { agencyId: caller.agencyId, source } },
      create: { agencyId: caller.agencyId, source, assigneeId },
      update: { assigneeId },
    });
    return this.routes(caller);
  }

  /** The responsible-client rules on the clients the caller may see (T-1693, D-2250), by client name. */
  async clientRoutes(
    caller: Caller,
    query: PaginationQuery,
  ): Promise<InquiryClientRoutePage> {
    const where = {
      agencyId: caller.agencyId,
      client: { AND: [clientScope(caller), { archivedAt: null }] },
    } satisfies Prisma.ClientInquiryRouteWhereInput;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clientInquiryRoute.findMany({
        where,
        select: {
          client: { select: { id: true, name: true } },
          assignee: { select: PERSON_SELECT },
        },
        orderBy: [{ client: { name: 'asc' } }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.clientInquiryRoute.count({ where }),
    ]);
    return {
      items: rows.flatMap((r) =>
        r.client ? [{ client: r.client, assignee: r.assignee }] : [],
      ),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Sets who handles inquiries about a client (T-1693, D-2250, FLOW-010). The client must be one the caller
   * manages (404 otherwise) and the person an active employee of the agency (400).
   */
  async setClientRoute(
    caller: Caller,
    clientId: string,
    assigneeId: string,
  ): Promise<InquiryClientRoutePage> {
    await this.clientInScope(caller, clientId, 404);
    await this.assertAssignable(caller, assigneeId);
    await this.prisma.clientInquiryRoute.upsert({
      where: { clientId },
      create: { agencyId: caller.agencyId, clientId, assigneeId },
      update: { assigneeId },
    });
    return this.clientRoutes(caller, { page: 1, pageSize: 20 });
  }

  private async assertAssignable(caller: Caller, assigneeId: string) {
    if (!(await this.activeEmployee(caller, assigneeId))) {
      throw new BadRequestException(
        'Choose an active employee to handle these inquiries.',
      );
    }
  }

  private async activeEmployee(
    caller: Caller,
    id: string,
  ): Promise<string | null> {
    const user = await this.prisma.user.findFirst({
      where: { id, ...inAgency(caller), archivedAt: null },
      select: { id: true },
    });
    return user?.id ?? null;
  }

  /** A client of the agency the caller may see and that is not archived; else 400 (a body field) or 404 (the path). */
  private async clientInScope(
    caller: Caller,
    clientId: string,
    status: 400 | 404,
  ) {
    const client = await this.prisma.client.findFirst({
      where: {
        AND: [
          { id: clientId, archivedAt: null },
          inAgency(caller),
          clientScope(caller),
        ],
      },
      select: { id: true },
    });
    if (client) return;
    if (status === 400) {
      throw new BadRequestException('Choose one of your clients.');
    }
    throw new NotFoundException('This client was not found.');
  }

  /**
   * Who an inquiry goes to (T-1641, T-1693, D-2250): the named client's rule, else that client's manager, else the
   * source's rule, each only while the person is still active in the agency; else the Owner (the caller, or the
   * agency's oldest active one).
   */
  private async assigneeFor(
    caller: Caller,
    source: InquirySource,
    clientId: string | null,
  ): Promise<string> {
    if (clientId) {
      const client = await this.prisma.client.findFirstOrThrow({
        where: { id: clientId, ...inAgency(caller) },
        select: {
          managerId: true,
          inquiryRoute: { select: { assigneeId: true } },
        },
      });
      for (const id of [client.inquiryRoute?.assigneeId, client.managerId]) {
        const active = id ? await this.activeEmployee(caller, id) : null;
        if (active) return active;
      }
    }
    const rule = await this.prisma.clientInquiryRoute.findUnique({
      where: { agencyId_source: { agencyId: caller.agencyId, source } },
      select: { assigneeId: true },
    });
    if (rule) {
      const active = await this.activeEmployee(caller, rule.assigneeId);
      if (active) return active;
    }
    if (caller.role === 'BOSS') return caller.id;
    const owner = await this.prisma.user.findFirst({
      where: { ...inAgency(caller), role: 'BOSS', archivedAt: null },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    if (!owner) throw new NotFoundException('No active Owner was found.');
    return owner.id;
  }
}
