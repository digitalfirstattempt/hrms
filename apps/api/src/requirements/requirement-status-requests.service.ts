import { isManager, isOwner, type RequirementStatus } from '@fa/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { createNotifications } from '../common/create-notifications.js';
import { requirementScope } from '../common/data-scope.js';
import { audienceIds } from '../common/notification-audience.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreateRequirementStatusRequestDto,
  RequirementStatusRequestPage,
  RequirementStatusRequestResponse,
} from './dto/requirement-status-request.dto.js';
import type { RejectRequirementDto } from './dto/reject-requirement.dto.js';

type Caller = Pick<
  SessionUser,
  'id' | 'name' | 'role' | 'reportsToId' | 'agencyId'
>;

const NOT_FOUND = 'This requirement was not found.';
const REQUEST_NOT_FOUND = 'This request was not found.';
const OWNER_DECIDES = 'Only the Owner decides a hold or close request.';
const MANAGER_ASKS = 'Only a Manager asks for a hold or close.';
const OWNER_DIRECT =
  'The Owner changes the status directly; there is nothing to ask.';
const ALREADY_THERE = 'This requirement already has that status.';
const ALREADY_ASKED =
  'A request for this requirement is already waiting for the Owner.';
const NOT_WAITING = 'This request is no longer waiting for the Owner.';
const ONLY_REQUESTER = 'Only the person who asked can cancel the request.';

const STAFF_SELECT = {
  select: { id: true, name: true, role: true },
} as const;

const REQUEST_SELECT = {
  id: true,
  requestedStatus: true,
  reason: true,
  status: true,
  requestedBy: STAFF_SELECT,
  decidedBy: STAFF_SELECT,
  decidedAt: true,
  decisionNote: true,
  createdAt: true,
} as const;

const STATUS_WORD: Record<'ON_HOLD' | 'CLOSED', string> = {
  ON_HOLD: 'put on hold',
  CLOSED: 'closed',
};

function toResponse(
  row: Prisma.RequirementStatusRequestGetPayload<{
    select: typeof REQUEST_SELECT;
  }>,
): RequirementStatusRequestResponse {
  const { decidedAt, createdAt, requestedStatus, ...rest } = row;
  return {
    ...rest,
    // The column holds a RequirementStatus, the CHECK keeps it to ON_HOLD or CLOSED.
    requestedStatus: requestedStatus as 'ON_HOLD' | 'CLOSED',
    decidedAt: decidedAt ? decidedAt.toISOString() : null,
    createdAt: createdAt.toISOString(),
  };
}

/**
 * Hold and close approval (T-1734, D-1734, Excel FLOW-017). A Manager asks to put a requirement On hold or Close it
 * with a mandatory reason; the status moves only when the Owner approves. Requests are never edited or deleted: the
 * rows are the history (who asked, why, who decided, when). The Owner changes the status directly through
 * `RequirementsService.update`; a Manager's direct edit to those two statuses is refused there.
 */
@Injectable()
export class RequirementStatusRequestsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The requests of one requirement in the caller's scope, newest first. */
  async list(
    caller: Caller,
    requirementId: string,
    query: PaginationQuery,
  ): Promise<RequirementStatusRequestPage> {
    const visible = await this.prisma.requirement.findFirst({
      where: { AND: [{ id: requirementId }, requirementScope(caller)] },
      select: { id: true },
    });
    if (!visible) throw new NotFoundException(NOT_FOUND);
    const where: Prisma.RequirementStatusRequestWhereInput = { requirementId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.requirementStatusRequest.findMany({
        where,
        select: REQUEST_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.requirementStatusRequest.count({ where }),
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
    requirementId: string,
    dto: CreateRequirementStatusRequestDto,
  ): Promise<RequirementStatusRequestResponse> {
    if (isOwner(caller.role)) throw new BadRequestException(OWNER_DIRECT);
    // Excel FLOW-017: the Manager requests. No other role asks, whatever it is granted on the module.
    if (!isManager(caller.role)) throw new ForbiddenException(MANAGER_ASKS);
    const id = await this.prisma.$transaction(async (tx) => {
      const requirement = await this.lock(tx, caller, requirementId);
      if (requirement.status === dto.status) {
        throw new ConflictException(ALREADY_THERE);
      }
      try {
        const row = await tx.requirementStatusRequest.create({
          data: {
            requirementId,
            requestedStatus: dto.status,
            reason: dto.reason,
            requestedById: caller.id,
          },
          select: { id: true },
        });
        const owners = await audienceIds(tx, caller, { role: 'BOSS' });
        await createNotifications(
          tx,
          owners.map((userId) => ({
            userId,
            kind: 'REQUIREMENT_APPROVAL_ASKED' as const,
            message: `${caller.name} asked to have ${requirement.title} (${requirement.clientName}) ${STATUS_WORD[dto.status]}: ${dto.reason}`,
          })),
        );
        return row.id;
      } catch (error) {
        // Two asks at once: the partial unique index lets one through.
        if (isUniqueViolation(error))
          throw new ConflictException(ALREADY_ASKED);
        throw error;
      }
    });
    return this.one(id);
  }

  async approve(
    caller: Caller,
    requirementId: string,
    requestId: string,
  ): Promise<RequirementStatusRequestResponse> {
    this.assertOwner(caller);
    await this.prisma.$transaction(async (tx) => {
      const requirement = await this.lock(tx, caller, requirementId);
      const request = await this.pending(tx, requirementId, requestId);
      await this.decide(tx, caller, requestId, 'APPROVED', null);
      const before = await tx.requirement.findUniqueOrThrow({
        where: { id: requirementId },
        select: {
          status: true,
          openings: true,
          priority: true,
          feePaise: true,
        },
      });
      if (before.status !== request.requestedStatus) {
        // A person's decision owns the status: the filled rule no longer reopens it (D-162).
        await tx.requirement.update({
          where: { id: requirementId },
          data: { status: request.requestedStatus, autoStatusAt: null },
        });
        await tx.requirementChange.create({
          data: {
            requirementId,
            fromStatus: before.status,
            toStatus: request.requestedStatus,
            fromOpenings: before.openings,
            toOpenings: before.openings,
            fromPriority: before.priority,
            toPriority: before.priority,
            fromFeePaise: before.feePaise,
            toFeePaise: before.feePaise,
            changedById: caller.id,
          },
        });
      }
      await this.tell(
        tx,
        caller,
        request.requestedById,
        `${caller.name} approved your request: ${requirement.title} (${requirement.clientName}) is now ${request.requestedStatus === 'CLOSED' ? 'closed' : 'on hold'}.`,
      );
    });
    return this.one(requestId);
  }

  async reject(
    caller: Caller,
    requirementId: string,
    requestId: string,
    dto: RejectRequirementDto,
  ): Promise<RequirementStatusRequestResponse> {
    this.assertOwner(caller);
    await this.prisma.$transaction(async (tx) => {
      const requirement = await this.lock(tx, caller, requirementId);
      const request = await this.pending(tx, requirementId, requestId);
      await this.decide(tx, caller, requestId, 'REJECTED', dto.reason);
      await this.tell(
        tx,
        caller,
        request.requestedById,
        `${caller.name} rejected your request for ${requirement.title} (${requirement.clientName}): ${dto.reason}`,
      );
    });
    return this.one(requestId);
  }

  /** The person who asked withdraws a request that is still waiting. */
  async cancel(
    caller: Caller,
    requirementId: string,
    requestId: string,
  ): Promise<RequirementStatusRequestResponse> {
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, caller, requirementId);
      const request = await this.pending(tx, requirementId, requestId);
      if (request.requestedById !== caller.id) {
        throw new ForbiddenException(ONLY_REQUESTER);
      }
      const { count } = await tx.requirementStatusRequest.updateMany({
        where: { id: requestId, status: 'PENDING' },
        data: { status: 'CANCELLED' },
      });
      if (count === 0) throw new ConflictException(NOT_WAITING);
    });
    return this.one(requestId);
  }

  private assertOwner(caller: Caller) {
    if (!isOwner(caller.role)) throw new ForbiddenException(OWNER_DECIDES);
  }

  /** Requirement in scope and not archived, row-locked so two steps on it run one after the other. */
  private async lock(
    tx: Prisma.TransactionClient,
    caller: Caller,
    requirementId: string,
  ): Promise<{ title: string; clientName: string; status: RequirementStatus }> {
    const row = await tx.requirement.findFirst({
      where: {
        AND: [{ id: requirementId }, requirementScope(caller)],
        archivedAt: null,
      },
      select: { title: true, status: true, client: { select: { name: true } } },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    // Row lock: Prisma can't express FOR UPDATE. The status is read again under it.
    const [locked] = await tx.$queryRaw<{ status: RequirementStatus }[]>`
      SELECT "status" FROM "requirements"
      WHERE "id" = ${requirementId} AND "archivedAt" IS NULL
      FOR UPDATE`;
    if (!locked) throw new NotFoundException(NOT_FOUND);
    return {
      title: row.title,
      clientName: row.client.name,
      status: locked.status,
    };
  }

  private async pending(
    tx: Prisma.TransactionClient,
    requirementId: string,
    requestId: string,
  ) {
    const request = await tx.requirementStatusRequest.findFirst({
      where: { id: requestId, requirementId },
      select: { status: true, requestedStatus: true, requestedById: true },
    });
    if (!request) throw new NotFoundException(REQUEST_NOT_FOUND);
    if (request.status !== 'PENDING') throw new ConflictException(NOT_WAITING);
    return {
      requestedStatus: request.requestedStatus as 'ON_HOLD' | 'CLOSED',
      requestedById: request.requestedById,
    };
  }

  /** Guarded on PENDING: a second decision at once finds no row and is a 409. */
  private async decide(
    tx: Prisma.TransactionClient,
    caller: Caller,
    requestId: string,
    to: 'APPROVED' | 'REJECTED',
    note: string | null,
  ) {
    const { count } = await tx.requirementStatusRequest.updateMany({
      where: { id: requestId, status: 'PENDING' },
      data: {
        status: to,
        decidedById: caller.id,
        decidedAt: new Date(),
        decisionNote: note,
      },
    });
    if (count === 0) throw new ConflictException(NOT_WAITING);
  }

  private async tell(
    tx: Prisma.TransactionClient,
    caller: Caller,
    userId: string,
    message: string,
  ) {
    if (userId === caller.id) return;
    const [person] = await audienceIds(tx, caller, { id: userId });
    if (!person) return;
    await createNotifications(tx, [
      { userId: person, kind: 'REQUIREMENT_APPROVAL_DECIDED', message },
    ]);
  }

  private async one(id: string): Promise<RequirementStatusRequestResponse> {
    return toResponse(
      await this.prisma.requirementStatusRequest.findUniqueOrThrow({
        where: { id },
        select: REQUEST_SELECT,
      }),
    );
  }
}
