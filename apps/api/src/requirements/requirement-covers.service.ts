import { canManage } from '@fa/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { notifyCover } from '../common/cover-notices.js';
import { requirementScope } from '../common/data-scope.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreateRequirementCoverDto,
  ListRequirementCoversQuery,
  RequirementCoverPage,
  RequirementCoverResponse,
} from './dto/requirement-cover.dto.js';
import { assignableScope } from './requirements.service.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;
type Tx = Prisma.TransactionClient;

const NOT_FOUND = 'This requirement was not found.';
/** A cover is a Manager's call (Excel FLOW-052, T-1731): Owner and Manager only. */
const MANAGER_ONLY = 'Only a Manager can set up or end a cover.';

export function assertCanCover(caller: Pick<SessionUser, 'role'>): void {
  if (!canManage(caller.role)) throw new ForbiddenException(MANAGER_ONLY);
}
const COVER_NOT_FOUND = 'This cover was not found.';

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

type CoverRow = Prisma.RequirementCoverGetPayload<{
  select: typeof COVER_SELECT;
}>;

function toResponse(row: CoverRow): RequirementCoverResponse {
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

async function lockRequirement(tx: Tx, id: string): Promise<void> {
  const [locked] = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "requirements" WHERE "id" = ${id} FOR UPDATE`;
  if (!locked) throw new NotFoundException(NOT_FOUND);
}

/**
 * Temporary cover on a requirement (T-1644): one person stands in for another between two dates and the
 * original is put back the day after. Every swap writes `requirement_assignment_changes` rows (who is
 * `createdById`, the person who set the cover up), so the cover is audited at both ends, and tells the two
 * people (`REQUIREMENT_COVER`, T-1901) when it starts and when it ends.
 */
@Injectable()
export class RequirementCoversService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    caller: Caller,
    requirementId: string,
    query: ListRequirementCoversQuery,
  ): Promise<RequirementCoverPage> {
    await this.visible(caller, requirementId, false);
    const where: Prisma.RequirementCoverWhereInput = {
      requirementId,
      ...(query.status ? { status: query.status } : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.requirementCover.findMany({
        where,
        select: COVER_SELECT,
        orderBy: [{ startsOn: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.requirementCover.count({ where }),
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
    dto: CreateRequirementCoverDto,
    now: Date = new Date(),
  ): Promise<RequirementCoverResponse> {
    assertCanCover(caller);
    await this.visible(caller, requirementId, true);
    const today = indiaDay(now);
    if (dto.fromUserId === dto.toUserId) {
      throw new BadRequestException('Choose two different people.');
    }
    if (dto.startsOn < today) {
      throw new BadRequestException('The cover cannot start in the past.');
    }
    if (dto.endsOn < dto.startsOn) {
      throw new BadRequestException(
        'The end date cannot be before the start date.',
      );
    }
    const people = await this.prisma.user.findMany({
      where: {
        AND: [
          { id: { in: [dto.fromUserId, dto.toUserId] } },
          { archivedAt: null },
          assignableScope(caller),
        ],
      },
      select: { id: true },
    });
    if (people.length !== 2) {
      throw new BadRequestException(
        'Choose active team leads or recruiters you may assign.',
      );
    }
    const id = await this.prisma.$transaction(async (tx) => {
      await lockRequirement(tx, requirementId);
      const from = await tx.requirementAssignment.findFirst({
        where: { requirementId, userId: dto.fromUserId },
        select: { id: true },
      });
      if (!from) {
        throw new BadRequestException(
          'The person being covered is not assigned to this requirement.',
        );
      }
      const to = await tx.requirementAssignment.findFirst({
        where: { requirementId, userId: dto.toUserId },
        select: { id: true },
      });
      if (to) {
        throw new ConflictException(
          'The person who covers is already assigned to this requirement.',
        );
      }
      const open = await tx.requirementCover.count({
        where: {
          requirementId,
          status: { in: ['PENDING', 'ACTIVE'] },
          OR: [
            { fromUserId: { in: [dto.fromUserId, dto.toUserId] } },
            { toUserId: { in: [dto.fromUserId, dto.toUserId] } },
          ],
        },
      });
      if (open > 0) {
        throw new ConflictException(
          'One of these people is already in a cover on this requirement.',
        );
      }
      const cover = await tx.requirementCover.create({
        data: {
          requirementId,
          fromUserId: dto.fromUserId,
          toUserId: dto.toUserId,
          startsOn: toDbDate(dto.startsOn),
          endsOn: toDbDate(dto.endsOn),
          createdById: caller.id,
        },
        select: { id: true },
      });
      if (dto.startsOn <= today) await this.start(tx, cover.id);
      return cover.id;
    });
    return this.one(id);
  }

  /** Ends a cover now: a waiting one is cancelled, a running one hands the work back at once. */
  async cancel(
    caller: Caller,
    requirementId: string,
    coverId: string,
  ): Promise<RequirementCoverResponse> {
    assertCanCover(caller);
    await this.visible(caller, requirementId, true);
    await this.prisma.$transaction(async (tx) => {
      await lockRequirement(tx, requirementId);
      const cover = await tx.requirementCover.findFirst({
        where: { id: coverId, requirementId },
        select: { status: true },
      });
      if (!cover) throw new NotFoundException(COVER_NOT_FOUND);
      if (cover.status === 'PENDING') {
        await tx.requirementCover.updateMany({
          where: { id: coverId, status: 'PENDING' },
          data: { status: 'CANCELLED' },
        });
      } else if (cover.status === 'ACTIVE') {
        await this.end(tx, coverId, 'CANCELLED');
      } else {
        throw new ConflictException('This cover has already finished.');
      }
    });
    return this.one(coverId);
  }

  /**
   * The runner's tick: puts back every cover whose end date has passed and starts every cover whose
   * start date has come. Safe to run twice (each step claims its row with a guarded update).
   */
  async processDue(now: Date = new Date()): Promise<number> {
    const today = toDbDate(indiaDay(now));
    const ending = await this.prisma.requirementCover.findMany({
      where: { status: 'ACTIVE', endsOn: { lt: today } },
      select: { id: true, requirementId: true },
      take: 200,
    });
    const starting = await this.prisma.requirementCover.findMany({
      where: { status: 'PENDING', startsOn: { lte: today } },
      select: { id: true, requirementId: true },
      take: 200,
    });
    for (const { id, requirementId } of ending) {
      await this.prisma.$transaction(async (tx) => {
        await lockRequirement(tx, requirementId);
        await this.end(tx, id, 'ENDED');
      });
    }
    for (const { id, requirementId } of starting) {
      await this.prisma.$transaction(async (tx) => {
        await lockRequirement(tx, requirementId);
        await this.start(tx, id);
      });
    }
    return ending.length + starting.length;
  }

  /** PENDING to ACTIVE: swaps the two people. A cover that cannot run any more is cancelled. */
  private async start(tx: Tx, id: string): Promise<void> {
    const { count } = await tx.requirementCover.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: 'ACTIVE' },
    });
    if (count === 0) return;
    const cover = await tx.requirementCover.findFirstOrThrow({
      where: { id },
      select: {
        requirementId: true,
        fromUserId: true,
        toUserId: true,
        createdById: true,
        endsOn: true,
        requirement: { select: { title: true } },
        fromUser: { select: { id: true, name: true } },
        toUser: { select: { id: true, name: true, archivedAt: true } },
      },
    });
    const [from, to] = await Promise.all([
      tx.requirementAssignment.findFirst({
        where: {
          requirementId: cover.requirementId,
          userId: cover.fromUserId,
        },
        select: { id: true },
      }),
      tx.requirementAssignment.findFirst({
        where: { requirementId: cover.requirementId, userId: cover.toUserId },
        select: { id: true },
      }),
    ]);
    if (!from || to || cover.toUser.archivedAt) {
      await tx.requirementCover.update({
        where: { id },
        data: { status: 'CANCELLED' },
      });
      return;
    }
    await tx.requirementAssignment.delete({ where: { id: from.id } });
    await tx.requirementAssignment.create({
      data: {
        requirementId: cover.requirementId,
        userId: cover.toUserId,
        assignedById: cover.createdById,
      },
    });
    await tx.requirementAssignmentChange.createMany({
      data: [
        {
          requirementId: cover.requirementId,
          userId: cover.fromUserId,
          action: 'REMOVED',
          changedById: cover.createdById,
        },
        {
          requirementId: cover.requirementId,
          userId: cover.toUserId,
          action: 'ASSIGNED',
          changedById: cover.createdById,
        },
      ],
    });
    await notifyCover(
      tx,
      {
        id,
        fromUser: cover.fromUser,
        toUser: cover.toUser,
        endsOn: cover.endsOn,
      },
      { kind: 'REQUIREMENT_COVER', title: cover.requirement.title },
      'started',
    );
  }

  /** ACTIVE to `final`: takes the cover off and puts the original back if they can still work on it. */
  private async end(
    tx: Tx,
    id: string,
    final: 'ENDED' | 'CANCELLED',
  ): Promise<void> {
    const { count } = await tx.requirementCover.updateMany({
      where: { id, status: 'ACTIVE' },
      data: { status: final },
    });
    if (count === 0) return;
    const cover = await tx.requirementCover.findFirstOrThrow({
      where: { id },
      select: {
        requirementId: true,
        fromUserId: true,
        toUserId: true,
        createdById: true,
        endsOn: true,
        requirement: { select: { title: true } },
        fromUser: { select: { id: true, name: true, archivedAt: true } },
        toUser: { select: { id: true, name: true } },
      },
    });
    const removed = await tx.requirementAssignment.deleteMany({
      where: { requirementId: cover.requirementId, userId: cover.toUserId },
    });
    if (removed.count > 0) {
      await tx.requirementAssignmentChange.create({
        data: {
          requirementId: cover.requirementId,
          userId: cover.toUserId,
          action: 'REMOVED',
          changedById: cover.createdById,
        },
      });
    }
    const back = await tx.requirementAssignment.findFirst({
      where: { requirementId: cover.requirementId, userId: cover.fromUserId },
      select: { id: true },
    });
    if (!back && !cover.fromUser.archivedAt) {
      await tx.requirementAssignment.create({
        data: {
          requirementId: cover.requirementId,
          userId: cover.fromUserId,
          assignedById: cover.createdById,
        },
      });
      await tx.requirementAssignmentChange.create({
        data: {
          requirementId: cover.requirementId,
          userId: cover.fromUserId,
          action: 'ASSIGNED',
          changedById: cover.createdById,
        },
      });
    }
    await notifyCover(
      tx,
      {
        id,
        fromUser: cover.fromUser,
        toUser: cover.toUser,
        endsOn: cover.endsOn,
      },
      { kind: 'REQUIREMENT_COVER', title: cover.requirement.title },
      'ended',
    );
  }

  private async one(id: string): Promise<RequirementCoverResponse> {
    return toResponse(
      await this.prisma.requirementCover.findFirstOrThrow({
        where: { id },
        select: COVER_SELECT,
      }),
    );
  }

  private async visible(
    caller: Caller,
    id: string,
    live: boolean,
  ): Promise<void> {
    const row = await this.prisma.requirement.findFirst({
      where: {
        AND: [
          { id },
          requirementScope(caller),
          live ? { archivedAt: null } : {},
        ],
      },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
  }
}
