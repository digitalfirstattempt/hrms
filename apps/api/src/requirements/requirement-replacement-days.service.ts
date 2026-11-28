import {
  canAskReplacementDays,
  canDecideReplacementDays,
  canSeeReplacementDays,
} from '@fa/shared';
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
  CreateReplacementDaysRequestDto,
  ReplacementDaysRequestPage,
  ReplacementDaysRequestResponse,
} from './dto/replacement-days-request.dto.js';
import type { RejectRequirementDto } from './dto/reject-requirement.dto.js';

type Caller = Pick<
  SessionUser,
  'id' | 'name' | 'role' | 'reportsToId' | 'agencyId'
>;

const NOT_FOUND = 'This requirement was not found.';
const REQUEST_NOT_FOUND = 'This request was not found.';
const NO_ACCESS = 'You do not have permission to do this.';
const TL_ASKS = 'Only a Team Lead asks to change the replacement days.';
const DIRECT =
  'You change the replacement days directly in the requirement; there is nothing to ask.';
const DECIDERS =
  "Only the client's Manager or the Owner decides a replacement days request.";
const SAME_DAYS = 'The requirement already has these replacement days.';
const ALREADY_ASKED =
  'A replacement days request for this requirement is already waiting.';
const NOT_WAITING = 'This request is no longer waiting for a decision.';
const ONLY_REQUESTER = 'Only the person who asked can withdraw the request.';

const STAFF_SELECT = {
  select: { id: true, name: true, role: true },
} as const;

const REQUEST_SELECT = {
  id: true,
  fromDays: true,
  toDays: true,
  reason: true,
  status: true,
  requestedBy: STAFF_SELECT,
  decidedBy: STAFF_SELECT,
  decidedAt: true,
  decisionNote: true,
  createdAt: true,
} as const;

/** "90 days", or "none" for a JD without replacement days. */
export function daysText(days: number | null): string {
  if (days === null) return 'none';
  return days === 1 ? '1 day' : `${days} days`;
}

function toResponse(
  row: Prisma.RequirementReplacementDaysRequestGetPayload<{
    select: typeof REQUEST_SELECT;
  }>,
): ReplacementDaysRequestResponse {
  const { decidedAt, createdAt, ...rest } = row;
  return {
    ...rest,
    decidedAt: decidedAt ? decidedAt.toISOString() : null,
    createdAt: createdAt.toISOString(),
  };
}

/**
 * JD replacement days override (T-1746, D-2360, Excel FLOW-043 "optional JD override with manager approval"). A Team
 * Lead on the job asks to change `requirements.replacementDays` with a reason; the client's Manager (the only Manager
 * whose `requirementScope` holds the job) or the Owner approves, which sets the days and writes a `requirement_changes`
 * row, or rejects with a reason. Owner and Manager edit the days directly (`RequirementsService.update`). Rows are
 * never edited or deleted: they are the history. The pattern of `RequirementStatusRequestsService` (T-1734).
 */
@Injectable()
export class RequirementReplacementDaysService {
  constructor(private readonly prisma: PrismaService) {}

  /** The requests of one requirement in the caller's scope, newest first. Roles that may not see the days get 403. */
  async list(
    caller: Caller,
    requirementId: string,
    query: PaginationQuery,
  ): Promise<ReplacementDaysRequestPage> {
    if (!canSeeReplacementDays(caller.role)) {
      throw new ForbiddenException(NO_ACCESS);
    }
    const visible = await this.prisma.requirement.findFirst({
      where: { AND: [{ id: requirementId }, requirementScope(caller)] },
      select: { id: true },
    });
    if (!visible) throw new NotFoundException(NOT_FOUND);
    const where: Prisma.RequirementReplacementDaysRequestWhereInput = {
      requirementId,
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.requirementReplacementDaysRequest.findMany({
        where,
        select: REQUEST_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.requirementReplacementDaysRequest.count({ where }),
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
    dto: CreateReplacementDaysRequestDto,
  ): Promise<ReplacementDaysRequestResponse> {
    // An unknown, archived or out-of-scope job is a 404 before any role answer (T-2407), so the 400 and 403 never
    // confirm it exists. The same `where` as `lock`, which checks it again under the row lock.
    const visible = await this.prisma.requirement.findFirst({
      where: {
        AND: [{ id: requirementId }, requirementScope(caller)],
        archivedAt: null,
      },
      select: { id: true },
    });
    if (!visible) throw new NotFoundException(NOT_FOUND);
    if (canDecideReplacementDays(caller.role)) {
      throw new BadRequestException(DIRECT);
    }
    if (!canAskReplacementDays(caller.role)) {
      throw new ForbiddenException(TL_ASKS);
    }
    const id = await this.prisma.$transaction(async (tx) => {
      const requirement = await this.lock(tx, caller, requirementId);
      if (requirement.replacementDays === dto.replacementDays) {
        throw new ConflictException(SAME_DAYS);
      }
      try {
        const row = await tx.requirementReplacementDaysRequest.create({
          data: {
            requirementId,
            fromDays: requirement.replacementDays,
            toDays: dto.replacementDays,
            reason: dto.reason,
            requestedById: caller.id,
          },
          select: { id: true },
        });
        // The client's Manager and the Owner decide, so both are told.
        const deciders = await audienceIds(tx, caller, {
          OR: [
            { role: 'BOSS' },
            ...(requirement.managerId ? [{ id: requirement.managerId }] : []),
          ],
        });
        await createNotifications(
          tx,
          deciders.map((userId) => ({
            userId,
            kind: 'REQUIREMENT_APPROVAL_ASKED' as const,
            message: `${caller.name} asked to change the replacement days of ${requirement.title} (${requirement.clientName}) from ${daysText(requirement.replacementDays)} to ${daysText(dto.replacementDays)}: ${dto.reason}`,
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

  /** The days change now and the change log gets a row by the approver. The JD approval is not reopened (D-2360). */
  async approve(
    caller: Caller,
    requirementId: string,
    requestId: string,
  ): Promise<ReplacementDaysRequestResponse> {
    this.assertDecider(caller);
    await this.prisma.$transaction(async (tx) => {
      const requirement = await this.lock(tx, caller, requirementId);
      const request = await this.pending(tx, requirementId, requestId);
      await this.decide(tx, caller, requestId, 'APPROVED', null);
      if (requirement.replacementDays !== request.toDays) {
        const before = await tx.requirement.findUniqueOrThrow({
          where: { id: requirementId },
          select: {
            status: true,
            openings: true,
            priority: true,
            feePaise: true,
          },
        });
        await tx.requirement.update({
          where: { id: requirementId },
          data: { replacementDays: request.toDays },
        });
        await tx.requirementChange.create({
          data: {
            requirementId,
            fromStatus: before.status,
            toStatus: before.status,
            fromOpenings: before.openings,
            toOpenings: before.openings,
            fromPriority: before.priority,
            toPriority: before.priority,
            fromFeePaise: before.feePaise,
            toFeePaise: before.feePaise,
            fromReplacementDays: requirement.replacementDays,
            toReplacementDays: request.toDays,
            changedById: caller.id,
          },
        });
      }
      await this.tell(
        tx,
        caller,
        request.requestedById,
        `${caller.name} approved your request: ${requirement.title} (${requirement.clientName}) now has ${daysText(request.toDays)} of replacement.`,
      );
    });
    return this.one(requestId);
  }

  async reject(
    caller: Caller,
    requirementId: string,
    requestId: string,
    dto: RejectRequirementDto,
  ): Promise<ReplacementDaysRequestResponse> {
    this.assertDecider(caller);
    await this.prisma.$transaction(async (tx) => {
      const requirement = await this.lock(tx, caller, requirementId);
      const request = await this.pending(tx, requirementId, requestId);
      await this.decide(tx, caller, requestId, 'REJECTED', dto.reason);
      await this.tell(
        tx,
        caller,
        request.requestedById,
        `${caller.name} rejected your replacement days request for ${requirement.title} (${requirement.clientName}): ${dto.reason}`,
      );
    });
    return this.one(requestId);
  }

  /** The person who asked withdraws a request that is still waiting. */
  async cancel(
    caller: Caller,
    requirementId: string,
    requestId: string,
  ): Promise<ReplacementDaysRequestResponse> {
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, caller, requirementId);
      const request = await this.pending(tx, requirementId, requestId);
      if (request.requestedById !== caller.id) {
        throw new ForbiddenException(ONLY_REQUESTER);
      }
      const { count } = await tx.requirementReplacementDaysRequest.updateMany({
        where: { id: requestId, status: 'PENDING' },
        data: { status: 'CANCELLED' },
      });
      if (count === 0) throw new ConflictException(NOT_WAITING);
    });
    return this.one(requestId);
  }

  /** Owner, or a Manager: `lock` then limits a Manager to the jobs of the clients they manage. */
  private assertDecider(caller: Caller) {
    if (!canDecideReplacementDays(caller.role)) {
      throw new ForbiddenException(DECIDERS);
    }
  }

  /** Requirement in scope and not archived, row-locked so two steps on it run one after the other. */
  private async lock(
    tx: Prisma.TransactionClient,
    caller: Caller,
    requirementId: string,
  ): Promise<{
    title: string;
    clientName: string;
    managerId: string | null;
    replacementDays: number | null;
  }> {
    const row = await tx.requirement.findFirst({
      where: {
        AND: [{ id: requirementId }, requirementScope(caller)],
        archivedAt: null,
      },
      select: {
        title: true,
        client: { select: { name: true, managerId: true } },
      },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    // Row lock: Prisma can't express FOR UPDATE. The days are read again under it.
    const [locked] = await tx.$queryRaw<{ replacementDays: number | null }[]>`
      SELECT "replacementDays" FROM "requirements"
      WHERE "id" = ${requirementId} AND "archivedAt" IS NULL
      FOR UPDATE`;
    if (!locked) throw new NotFoundException(NOT_FOUND);
    return {
      title: row.title,
      clientName: row.client.name,
      managerId: row.client.managerId,
      replacementDays: locked.replacementDays,
    };
  }

  private async pending(
    tx: Prisma.TransactionClient,
    requirementId: string,
    requestId: string,
  ) {
    const request = await tx.requirementReplacementDaysRequest.findFirst({
      where: { id: requestId, requirementId },
      select: { status: true, toDays: true, requestedById: true },
    });
    if (!request) throw new NotFoundException(REQUEST_NOT_FOUND);
    if (request.status !== 'PENDING') throw new ConflictException(NOT_WAITING);
    return { toDays: request.toDays, requestedById: request.requestedById };
  }

  /** Guarded on PENDING: a second decision at once finds no row and is a 409. */
  private async decide(
    tx: Prisma.TransactionClient,
    caller: Caller,
    requestId: string,
    to: 'APPROVED' | 'REJECTED',
    note: string | null,
  ) {
    const { count } = await tx.requirementReplacementDaysRequest.updateMany({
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

  private async one(id: string): Promise<ReplacementDaysRequestResponse> {
    return toResponse(
      await this.prisma.requirementReplacementDaysRequest.findUniqueOrThrow({
        where: { id },
        select: REQUEST_SELECT,
      }),
    );
  }
}
