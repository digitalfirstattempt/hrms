import {
  CLIENT_INQUIRY_PUBLIC_PATH,
  INQUIRY_SOURCE_LABEL,
  INQUIRY_SOURCES,
  isOwner,
  type InquirySource,
} from '@fa/shared';
import { ConfigService } from '@nestjs/config';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AppSettingsService } from '../app-settings/app-settings.service.js';
import { jwtSecret } from '../auth/session.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  hashOnboardingToken,
  LINK_NOT_AVAILABLE,
  newOnboardingToken,
} from '../client-onboarding/onboarding-token.js';
import {
  recordRoutedMove,
  routingCover,
} from '../clients/client-cover-leads.js';
import { inAgency } from '../common/agency.js';
import { createNotifications } from '../common/create-notifications.js';
import { clientInquiryScope, clientScope } from '../common/data-scope.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  INQUIRY_STAMP_STALE,
  INQUIRY_TOO_FAST,
  checkInquiryFormStamp,
  inquiryFormStamp,
} from './inquiry-form-stamp.js';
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
import type {
  ClientInquiryPublicPageResponse,
  CreatedClientInquiryPublicPageResponse,
  PublicClientInquiryDto,
  PublicClientInquiryPageResponse,
  PublicClientInquiryReceiptResponse,
} from './dto/public-client-inquiry.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/**
 * The audit row of a routing rule set, changed or cleared (T-2133, D-2374), in the rule's transaction. Setting the
 * person it already names writes none.
 */
async function logRouteChange(
  tx: Prisma.TransactionClient,
  caller: Caller,
  rule: { source: InquirySource } | { clientId: string },
  from: string | null | undefined,
  to: string | null,
): Promise<void> {
  if ((from ?? null) === to) return;
  await tx.clientInquiryRouteChange.create({
    data: {
      agencyId: caller.agencyId,
      ...rule,
      fromAssigneeId: from ?? null,
      toAssigneeId: to,
      changedById: caller.id,
    },
  });
}

/** The bell notice of a routed inquiry (T-2116, D-2312). */
export function inquiryRoutedMessage(
  from: string,
  source: InquirySource,
  client: string | null,
): string {
  const about = client ? ` about ${client}` : '';
  return `A client inquiry from ${from}${about} (source ${INQUIRY_SOURCE_LABEL[source]}) was routed to you. Its prospect is yours.`;
}

/** The bell notice of a rule that now names someone (T-2116, D-2312). */
export function routeRuleMessage(
  rule: { source: InquirySource } | { client: string },
): string {
  return 'source' in rule
    ? `You now handle client inquiries with source ${INQUIRY_SOURCE_LABEL[rule.source]}.`
    : `You now handle client inquiries about ${rule.client}.`;
}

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
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AppSettingsService,
    private readonly config: ConfigService,
  ) {}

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

  /**
   * Stores the inquiry, routes it by its source's rule and opens its prospect. The person it goes to gets a bell
   * notice in the same transaction (T-2116), unless they logged it themselves; `notifySelf` is for the public form,
   * where the Owner only stands in as the actor. When the person routed to is away on a running client-manager cover,
   * the inquiry and its prospect go to the covering person and come back when the cover ends (T-2156, D-22156).
   */
  async create(
    caller: Caller,
    dto: CreateClientInquiryDto,
    notifySelf = false,
  ): Promise<ClientInquiryResponse> {
    if (dto.clientId) await this.clientInScope(caller, dto.clientId, 400);
    const routedId = await this.assigneeFor(
      caller,
      dto.source,
      dto.clientId ?? null,
    );
    const row = await this.prisma.$transaction(async (tx) => {
      const cover = await routingCover(
        tx,
        caller.agencyId,
        routedId,
        dto.clientId ?? null,
      );
      const assigneeId = cover?.toUserId ?? routedId;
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
      if (cover) {
        await recordRoutedMove(tx, cover, {
          prospectId: prospect.id,
          inquiryId: inquiry.id,
          fromUserId: routedId,
        });
      }
      const saved = await tx.clientInquiry.findUniqueOrThrow({
        where: { id: inquiry.id },
        select: INQUIRY_SELECT,
      });
      if (notifySelf || assigneeId !== caller.id) {
        await createNotifications(tx, [
          {
            userId: assigneeId,
            kind: 'CLIENT_INQUIRY_ROUTED',
            message: inquiryRoutedMessage(
              dto.company ?? dto.name,
              dto.source,
              saved.client?.name ?? null,
            ),
          },
        ]);
      }
      return saved;
    });
    return toResponse(row);
  }

  /**
   * The agency's public website inquiry form (T-1692, D-2251): whether it is on and whether its link was made. The
   * token is never read back: only its hash is stored, like the public vendor page (D-2200).
   */
  async publicPage(caller: Caller): Promise<ClientInquiryPublicPageResponse> {
    const agency = await this.prisma.agency.findUniqueOrThrow({
      where: { id: caller.agencyId },
      select: { clientInquiryTokenHash: true },
    });
    return {
      enabled: await this.settings.get(
        'clients.publicInquiries',
        caller.agencyId,
      ),
      hasLink: agency.clientInquiryTokenHash !== null,
    };
  }

  /** Makes the form's link: a fresh token, stored as its SHA-256 and shown only here. The Owner only (403). */
  async makePublicPageLink(
    caller: Caller,
  ): Promise<CreatedClientInquiryPublicPageResponse> {
    if (!isOwner(caller.role)) {
      throw new ForbiddenException('Only the Owner can make the form link.');
    }
    const token = newOnboardingToken();
    await this.prisma.agency.update({
      where: { id: caller.agencyId },
      data: { clientInquiryTokenHash: hashOnboardingToken(token) },
    });
    return {
      ...(await this.publicPage(caller)),
      token,
      path: `${CLIENT_INQUIRY_PUBLIC_PATH}/${token}`,
    };
  }

  async publicForm(token: string): Promise<PublicClientInquiryPageResponse> {
    const { agencyName } = await this.openForm(token);
    return {
      agencyName,
      formStamp: inquiryFormStamp(
        jwtSecret(this.config),
        hashOnboardingToken(token),
        Date.now(),
      ),
    };
  }

  /**
   * A website inquiry from the public form (T-1692, D-2251): source Website, routed and logged exactly like one an
   * Owner logs, with the agency's oldest active Owner as the actor. An email or mobile number is needed (400).
   * Spam (T-2116, D-2312): a filled hidden `website` field gets the usual answer and nothing is stored; the signed
   * `formStamp` must be at least `INQUIRY_MIN_FILL_MS` old (400 asks to send again) and at most a day (400, reload).
   */
  async submitPublic(
    token: string,
    body: PublicClientInquiryDto,
  ): Promise<PublicClientInquiryReceiptResponse> {
    const { agencyId, ownerId } = await this.openForm(token);
    const { formStamp, website, ...dto } = body;
    if (website) return { receivedAt: new Date().toISOString() };
    const stamp = checkInquiryFormStamp(
      jwtSecret(this.config),
      hashOnboardingToken(token),
      formStamp,
      Date.now(),
    );
    if (stamp === 'fast') throw new BadRequestException(INQUIRY_TOO_FAST);
    if (stamp === 'stale') throw new BadRequestException(INQUIRY_STAMP_STALE);
    if (!dto.email && !dto.phone) {
      throw new BadRequestException(
        'Enter an email or a mobile number so we can reply.',
      );
    }
    const owner = {
      id: ownerId,
      role: 'BOSS',
      reportsToId: null,
      agencyId,
    } as const;
    const received = await this.create(
      owner,
      { ...dto, source: 'WEBSITE', clientId: null },
      true,
    );
    return { receivedAt: received.createdAt };
  }

  /**
   * The agency behind a form token: an unknown token, an archived agency, one without an active Owner and a form the
   * Owner turned off are the one 404, so a token says nothing about why it fails.
   */
  private async openForm(token: string) {
    const agency = await this.prisma.agency.findFirst({
      where: {
        clientInquiryTokenHash: hashOnboardingToken(token),
        archivedAt: null,
      },
      select: {
        id: true,
        name: true,
        users: {
          where: { role: 'BOSS', archivedAt: null },
          orderBy: { createdAt: 'asc' },
          take: 1,
          select: { id: true },
        },
      },
    });
    const owner = agency?.users[0];
    if (
      !agency ||
      !owner ||
      !(await this.settings.get('clients.publicInquiries', agency.id))
    ) {
      throw new NotFoundException(LINK_NOT_AVAILABLE);
    }
    return { agencyId: agency.id, agencyName: agency.name, ownerId: owner.id };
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
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.clientInquiryRoute.findUnique({
        where: { agencyId_source: { agencyId: caller.agencyId, source } },
        select: { assigneeId: true },
      });
      await tx.clientInquiryRoute.upsert({
        where: { agencyId_source: { agencyId: caller.agencyId, source } },
        create: { agencyId: caller.agencyId, source, assigneeId },
        update: { assigneeId },
      });
      await logRouteChange(
        tx,
        caller,
        { source },
        before?.assigneeId,
        assigneeId,
      );
      await this.noticeNewHandler(tx, caller, before?.assigneeId, assigneeId, {
        source,
      });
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
    const client = await this.clientInScope(caller, clientId, 404);
    await this.assertAssignable(caller, assigneeId);
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.clientInquiryRoute.findUnique({
        where: { clientId },
        select: { assigneeId: true },
      });
      await tx.clientInquiryRoute.upsert({
        where: { clientId },
        create: { agencyId: caller.agencyId, clientId, assigneeId },
        update: { assigneeId },
      });
      await logRouteChange(
        tx,
        caller,
        { clientId },
        before?.assigneeId,
        assigneeId,
      );
      await this.noticeNewHandler(tx, caller, before?.assigneeId, assigneeId, {
        client: client.name,
      });
    });
    return this.clientRoutes(caller, { page: 1, pageSize: 20 });
  }

  /**
   * Clears the rule of a client (T-2116, D-2312): its inquiries go to the client's manager again, then the source
   * rule, then the Owner. Same access as setting it (404 for a client outside the caller's scope); no rule is a no-op.
   */
  async clearClientRoute(
    caller: Caller,
    clientId: string,
  ): Promise<InquiryClientRoutePage> {
    await this.clientInScope(caller, clientId, 404);
    await this.prisma.$transaction(async (tx) => {
      // The removed row names who it went to; a clear that found no rule writes no audit row (T-2133).
      const removed = await tx.clientInquiryRoute.findUnique({
        where: { clientId },
        select: { id: true, assigneeId: true },
      });
      if (!removed) return;
      const { count } = await tx.clientInquiryRoute.deleteMany({
        where: { id: removed.id },
      });
      if (count === 0) return;
      await logRouteChange(tx, caller, { clientId }, removed.assigneeId, null);
    });
    return this.clientRoutes(caller, { page: 1, pageSize: 20 });
  }

  /** A bell notice to the person a rule now names, when that is someone new and not the caller (T-2116). */
  private async noticeNewHandler(
    tx: Prisma.TransactionClient,
    caller: Caller,
    before: string | undefined,
    assigneeId: string,
    rule: { source: InquirySource } | { client: string },
  ) {
    if (before === assigneeId || assigneeId === caller.id) return;
    await createNotifications(tx, [
      {
        userId: assigneeId,
        kind: 'CLIENT_INQUIRY_ROUTED',
        message: routeRuleMessage(rule),
      },
    ]);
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
      select: { id: true, name: true },
    });
    if (client) return client;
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
