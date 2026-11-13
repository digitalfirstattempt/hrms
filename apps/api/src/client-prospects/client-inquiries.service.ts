import {
  INQUIRY_SOURCES,
  MANAGEMENT_ROLES,
  type InquirySource,
} from '@fa/shared';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
import { clientInquiryScope } from '../common/data-scope.js';
import { pageArgs } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  ClientInquiryPage,
  ClientInquiryResponse,
} from './dto/client-inquiry.response.js';
import type { CreateClientInquiryDto } from './dto/create-client-inquiry.dto.js';
import type { InquiryRoutesResponse } from './dto/inquiry-route.dto.js';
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
 * received and goes straight to the person the source's rule names: no random spread, no approval.
 * With no rule it goes to the agency's Owner. Each inquiry opens a prospect at New owned by that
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
    const assigneeId = await this.assigneeFor(caller, dto.source);
    const row = await this.prisma.$transaction(async (tx) => {
      const inquiry = await tx.clientInquiry.create({
        data: { ...dto, agencyId: caller.agencyId, assigneeId },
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
      where: { agencyId: caller.agencyId },
      select: { source: true, assignee: { select: PERSON_SELECT } },
    });
    return {
      items: INQUIRY_SOURCES.map((source) => ({
        source,
        assignee: rules.find((r) => r.source === source)?.assignee ?? null,
      })),
    };
  }

  /** Sets the rule of a source. The person must be an active Owner or Manager of the agency (400). */
  async setRoute(
    caller: Caller,
    source: InquirySource,
    assigneeId: string,
  ): Promise<InquiryRoutesResponse> {
    const assignee = await this.prisma.user.findFirst({
      where: {
        id: assigneeId,
        ...inAgency(caller),
        role: { in: [...MANAGEMENT_ROLES] },
        archivedAt: null,
      },
      select: { id: true },
    });
    if (!assignee) {
      throw new BadRequestException(
        'Choose an active manager or the Owner to handle these inquiries.',
      );
    }
    await this.prisma.clientInquiryRoute.upsert({
      where: { agencyId_source: { agencyId: caller.agencyId, source } },
      create: { agencyId: caller.agencyId, source, assigneeId },
      update: { assigneeId },
    });
    return this.routes(caller);
  }

  /** The rule's person while still active in the agency; otherwise the Owner (the caller, or the oldest active one). */
  private async assigneeFor(
    caller: Caller,
    source: InquirySource,
  ): Promise<string> {
    const rule = await this.prisma.clientInquiryRoute.findUnique({
      where: { agencyId_source: { agencyId: caller.agencyId, source } },
      select: { assigneeId: true },
    });
    if (rule) {
      const active = await this.prisma.user.findFirst({
        where: {
          id: rule.assigneeId,
          ...inAgency(caller),
          role: { in: [...MANAGEMENT_ROLES] },
          archivedAt: null,
        },
        select: { id: true },
      });
      if (active) return active.id;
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
