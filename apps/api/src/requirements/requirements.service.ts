import {
  canSeeRequirementFee,
  isOwner,
  MANAGER_ASSIGNABLE_ROLES,
  type RequirementPriority,
  type RequirementStatus,
} from '@fa/shared';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  clientScope,
  requirementScope,
  userEditScope,
} from '../common/data-scope.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { applyFilledRule, JOINED_LIVE } from './filled-rule.js';
import type { AssignmentChangePage } from './dto/assignment-change.response.js';
import type { AssignRequirementDto } from './dto/assign-requirement.dto.js';
import type { CreateRequirementDto } from './dto/create-requirement.dto.js';
import type { ListRequirementsQuery } from './dto/list-requirements.query.js';
import type { RequirementChangePage } from './dto/requirement-change.response.js';
import type {
  RequirementPage,
  RequirementResponse,
} from './dto/requirement.response.js';
import type { SetVendorPublicationDto } from './dto/set-vendor-publication.dto.js';
import type { UpdateRequirementDto } from './dto/update-requirement.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId'>;

/**
 * Most people on one requirement (D-015). Assigning past it is refused, so the nested
 * assignment list in every response is bounded and never cut short.
 */
export const MAX_ASSIGNEES = 50;

export const NOT_FOUND = 'This requirement was not found.';

const ALREADY_ASSIGNED = 'This person is already assigned to this requirement.';
const ALREADY_PUBLISHED =
  'This requirement is already published to all vendors.';
const NOT_PUBLISHED = 'This requirement is not published to all vendors.';

const STAFF_SELECT = {
  select: { id: true, name: true, role: true },
} as const;

/**
 * The fields of `RequirementResponse` every role may read. `feePaise` is added per caller by
 * `requirementSelect`.
 */
const REQUIREMENT_SELECT = {
  id: true,
  code: true,
  title: true,
  openings: true,
  status: true,
  priority: true,
  filledRule: true,
  autoReopen: true,
  autoStatusAt: true,
  publishedToVendors: true,
  _count: { select: { submissions: { where: JOINED_LIVE } } },
  location: true,
  description: true,
  createdAt: true,
  archivedAt: true,
  archivedBy: STAFF_SELECT,
  client: { select: { id: true, code: true, name: true } },
  assignments: {
    select: { createdAt: true, user: STAFF_SELECT, assignedBy: STAFF_SELECT },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: MAX_ASSIGNEES,
  },
} satisfies Prisma.RequirementSelect;

/**
 * What this caller may read about a requirement: `REQUIREMENT_SELECT`, plus `feePaise` for
 * `REQUIREMENT_FEE_ROLES` only (T-206, D-022). Not selected means the key is absent from the
 * response. Every requirement response uses it.
 */
export function requirementSelect(caller: Pick<Caller, 'role'>) {
  return {
    ...REQUIREMENT_SELECT,
    feePaise: canSeeRequirementFee(caller.role),
  } satisfies Prisma.RequirementSelect;
}

type RequirementRow = Prisma.RequirementGetPayload<{
  select: ReturnType<typeof requirementSelect>;
}>;

function toResponse(row: RequirementRow): RequirementResponse {
  const {
    assignments,
    createdAt,
    archivedAt,
    autoStatusAt,
    _count,
    ...fields
  } = row;
  return {
    ...fields,
    autoStatus: autoStatusAt !== null,
    joinedCount: _count.submissions,
    assignments: assignments.map((a) => ({
      user: a.user,
      assignedBy: a.assignedBy,
      assignedAt: a.createdAt.toISOString(),
    })),
    createdAt: createdAt.toISOString(),
    archivedAt: archivedAt?.toISOString() ?? null,
  };
}

/**
 * Who the caller may put on, or take off, a requirement (D-015): always a team lead or
 * recruiter. Owner: any of them. Manager: those in their own reporting chain
 * (`userEditScope`). TL: themselves and their direct reports. Anyone else: nobody.
 * Assigning also needs the person to be active; removing does not.
 */
export function assignableScope(caller: Caller): Prisma.UserWhereInput {
  const staff: Prisma.UserWhereInput = {
    role: { in: [...MANAGER_ASSIGNABLE_ROLES] },
  };
  switch (caller.role) {
    case 'BOSS':
      return staff;
    case 'MANAGER':
      return { AND: [staff, userEditScope(caller)] };
    case 'TL':
      return {
        AND: [staff, { OR: [{ id: caller.id }, { reportsToId: caller.id }] }],
      };
    default:
      return { id: { in: [] } };
  }
}

/** The 400 sentence when the chosen person is outside `assignableScope`. */
function notAssignable(caller: Caller): string {
  switch (caller.role) {
    case 'MANAGER':
      return 'Choose an active team lead or recruiter from your own team.';
    case 'TL':
      return 'Choose yourself or one of your active recruiters.';
    default:
      return 'Choose an active team lead or recruiter.';
  }
}

@Injectable()
export class RequirementsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Requirements in the caller's scope, newest first. Archived ones are left out. */
  async list(
    caller: Caller,
    query: ListRequirementsQuery,
  ): Promise<RequirementPage> {
    const filters: Prisma.RequirementWhereInput[] = [
      requirementScope(caller),
      { archivedAt: null },
    ];
    if (query.clientId) filters.push({ clientId: query.clientId });
    if (query.status) filters.push({ status: query.status });
    if (query.priority) filters.push({ priority: query.priority });
    if (query.location) {
      filters.push({
        location: { contains: query.location, mode: 'insensitive' },
      });
    }
    if (query.assigneeId) {
      filters.push({ assignments: { some: { userId: query.assigneeId } } });
    }
    if (query.q) {
      const contains = { contains: query.q, mode: 'insensitive' } as const;
      filters.push({
        OR: [
          { title: contains },
          { client: { name: contains } },
          { location: contains },
        ],
      });
    }
    const where: Prisma.RequirementWhereInput = { AND: filters };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.requirement.findMany({
        where,
        select: requirementSelect(caller),
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.requirement.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** One requirement in the caller's scope, archived or not; 404 otherwise. */
  async findOne(caller: Caller, id: string): Promise<RequirementResponse> {
    const row = await this.prisma.requirement.findFirst({
      where: { AND: [{ id }, requirementScope(caller)] },
      select: requirementSelect(caller),
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    return toResponse(row);
  }

  async create(
    caller: Caller,
    dto: CreateRequirementDto,
  ): Promise<RequirementResponse> {
    const client = await this.prisma.client.findFirst({
      where: {
        AND: [{ id: dto.clientId }, clientScope(caller), { archivedAt: null }],
      },
      select: { id: true },
    });
    if (!client) {
      throw new BadRequestException(
        isOwner(caller.role)
          ? 'Choose an active client.'
          : 'Choose an active client that you manage.',
      );
    }
    const row = await this.prisma.requirement.create({
      data: {
        clientId: client.id,
        title: dto.title,
        openings: dto.openings,
        status: dto.status,
        priority: dto.priority,
        filledRule: dto.filledRule,
        autoReopen: dto.autoReopen,
        location: dto.location,
        description: dto.description,
        feePaise: dto.feePaise,
        createdById: caller.id,
      },
      select: requirementSelect(caller),
    });
    return toResponse(row);
  }

  async update(
    caller: Caller,
    id: string,
    dto: UpdateRequirementDto,
  ): Promise<RequirementResponse> {
    await this.editable(caller, id);
    await this.prisma.$transaction(async (tx) => {
      // Row lock: Prisma can't express FOR UPDATE. Two edits at once would otherwise both log
      // the same `from` (the pattern of `ClientsService.update`).
      const [before] = await tx.$queryRaw<
        {
          status: RequirementStatus;
          openings: number;
          priority: RequirementPriority;
          feePaise: number | null;
        }[]
      >`
        SELECT "status", "openings", "priority", "feePaise" FROM "requirements"
        WHERE "id" = ${id} AND "archivedAt" IS NULL
        FOR UPDATE`;
      if (!before) throw new NotFoundException(NOT_FOUND);
      const updated = await tx.requirement.update({
        where: { id },
        // A person's own status edit is theirs: the rule no longer owns it, so it never reopens it (D-162).
        data: {
          ...dto,
          ...((dto.status !== undefined && dto.status !== before.status) ||
          dto.filledRule === 'OFF'
            ? { autoStatusAt: null }
            : {}),
        },
        select: {
          status: true,
          openings: true,
          priority: true,
          feePaise: true,
        },
      });
      // Only a different status, openings, priority or fee is a change worth a row (D-067).
      if (
        updated.status !== before.status ||
        updated.openings !== before.openings ||
        updated.priority !== before.priority ||
        updated.feePaise !== before.feePaise
      ) {
        await tx.requirementChange.create({
          data: {
            requirementId: id,
            fromStatus: before.status,
            toStatus: updated.status,
            fromOpenings: before.openings,
            toOpenings: updated.openings,
            fromPriority: before.priority,
            toPriority: updated.priority,
            fromFeePaise: before.feePaise,
            toFeePaise: updated.feePaise,
            changedById: caller.id,
          },
        });
      }
      // An edit of the openings or of the rule runs the rule again; any other edit leaves a job a person reopened
      // alone. A status set by hand in this same edit wins.
      const ruleEdit =
        dto.openings !== undefined ||
        dto.filledRule !== undefined ||
        dto.autoReopen !== undefined;
      if (ruleEdit && updated.status === before.status) {
        await applyFilledRule(tx, id, caller.id, 'EDIT');
      }
    });
    return this.read(caller, id);
  }

  /**
   * Archives a requirement (never deletes), recording who did it in the same write (T-461,
   * D-068). Its assignments and submissions stay. Archived in between is a 404, so the first
   * archive's time and person are never overwritten.
   */
  async archive(caller: Caller, id: string): Promise<RequirementResponse> {
    await this.editable(caller, id);
    const { count } = await this.prisma.requirement.updateMany({
      where: { id, archivedAt: null },
      data: { archivedAt: new Date(), archivedById: caller.id },
    });
    if (count === 0) throw new NotFoundException(NOT_FOUND);
    return this.read(caller, id);
  }

  /**
   * Publishes a requirement to every active vendor, or withdraws it (T-848, D-210). A guarded
   * `updateMany` on the old value plus a log row in one transaction: asking for the value it
   * already has is a 409, never an empty log row. Vendors it is assigned to keep seeing it.
   */
  async setVendorPublication(
    caller: Caller,
    id: string,
    dto: SetVendorPublicationDto,
  ): Promise<RequirementResponse> {
    await this.editable(caller, id);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.requirement.updateMany({
        where: { id, archivedAt: null, publishedToVendors: !dto.published },
        data: { publishedToVendors: dto.published },
      });
      if (count === 0) {
        throw new ConflictException(
          dto.published ? ALREADY_PUBLISHED : NOT_PUBLISHED,
        );
      }
      await tx.requirementVendorPublicationChange.create({
        data: {
          requirementId: id,
          published: dto.published,
          changedById: caller.id,
        },
      });
    });
    return this.read(caller, id);
  }

  /** Puts a team lead or recruiter on a requirement. `assignedById` is the caller. */
  async assign(
    caller: Caller,
    id: string,
    dto: AssignRequirementDto,
  ): Promise<RequirementResponse> {
    await this.editable(caller, id);
    const user = await this.prisma.user.findFirst({
      where: {
        AND: [
          { id: dto.userId },
          { archivedAt: null },
          assignableScope(caller),
        ],
      },
      select: { id: true },
    });
    if (!user) throw new BadRequestException(notAssignable(caller));
    const existing = await this.prisma.requirementAssignment.findFirst({
      where: { requirementId: id, userId: user.id },
      select: { id: true },
    });
    if (existing) throw new ConflictException(ALREADY_ASSIGNED);
    await this.prisma.$transaction(async (tx) => {
      // Row lock: Prisma can't express FOR UPDATE. Two assigns at once would otherwise both count
      // the same number of people and pass `MAX_ASSIGNEES` together.
      const [locked] = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "requirements"
        WHERE "id" = ${id} AND "archivedAt" IS NULL
        FOR UPDATE`;
      if (!locked) throw new NotFoundException(NOT_FOUND);
      const assignees = await tx.requirementAssignment.count({
        where: { requirementId: id },
      });
      if (assignees >= MAX_ASSIGNEES) {
        throw new BadRequestException(
          `A requirement can have at most ${MAX_ASSIGNEES} people assigned.`,
        );
      }
      try {
        await tx.requirementAssignment.create({
          data: { requirementId: id, userId: user.id, assignedById: caller.id },
        });
        await tx.requirementAssignmentChange.create({
          data: {
            requirementId: id,
            userId: user.id,
            action: 'ASSIGNED',
            changedById: caller.id,
          },
        });
      } catch (error) {
        // The same person assigned twice at once: the unique (requirement, user) index stops it.
        if (isUniqueViolation(error)) {
          throw new ConflictException(ALREADY_ASSIGNED);
        }
        throw error;
      }
    });
    return this.read(caller, id);
  }

  /**
   * Takes someone off a requirement: deletes the assignment row (D-015) and writes the
   * `REMOVED` trail row in the same transaction (D-062), so who removed whom is not lost.
   */
  async unassign(
    caller: Caller,
    id: string,
    userId: string,
  ): Promise<RequirementResponse> {
    await this.editable(caller, id);
    const assignment = await this.prisma.requirementAssignment.findFirst({
      where: { requirementId: id, userId, user: assignableScope(caller) },
      select: { id: true },
    });
    if (!assignment) {
      throw new NotFoundException('This assignment was not found.');
    }
    await this.prisma.$transaction(async (tx) => {
      // A second removal at once finds no row: `deleteMany` says so, and only one trail row is written.
      const { count } = await tx.requirementAssignment.deleteMany({
        where: { id: assignment.id },
      });
      if (count === 0) {
        throw new NotFoundException('This assignment was not found.');
      }
      await tx.requirementAssignmentChange.create({
        data: {
          requirementId: id,
          userId,
          action: 'REMOVED',
          changedById: caller.id,
        },
      });
    });
    return this.read(caller, id);
  }

  /**
   * Who was put on and taken off one requirement in scope, newest first, paginated (D-062).
   * A removed person's assignment row is gone; this is where the removal is kept.
   */
  async assignmentChanges(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<AssignmentChangePage> {
    const requirement = await this.prisma.requirement.findFirst({
      where: { AND: [{ id }, requirementScope(caller)] },
      select: { id: true },
    });
    if (!requirement) throw new NotFoundException(NOT_FOUND);
    const where: Prisma.RequirementAssignmentChangeWhereInput = {
      requirementId: id,
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.requirementAssignmentChange.findMany({
        where,
        select: {
          id: true,
          action: true,
          user: STAFF_SELECT,
          changedBy: STAFF_SELECT,
          createdAt: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.requirementAssignmentChange.count({ where }),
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
   * The status, openings, priority and fee edits of one requirement in scope, newest first,
   * paginated (D-067). Only fee roles call it (`@Roles`), so the fee is always in the rows.
   */
  async changes(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<RequirementChangePage> {
    const requirement = await this.prisma.requirement.findFirst({
      where: { AND: [{ id }, requirementScope(caller)] },
      select: { id: true },
    });
    if (!requirement) throw new NotFoundException(NOT_FOUND);
    const where: Prisma.RequirementChangeWhereInput = { requirementId: id };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.requirementChange.findMany({
        where,
        select: {
          id: true,
          fromStatus: true,
          toStatus: true,
          fromOpenings: true,
          toOpenings: true,
          fromPriority: true,
          toPriority: true,
          fromFeePaise: true,
          toFeePaise: true,
          changedBy: STAFF_SELECT,
          createdAt: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.requirementChange.count({ where }),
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
   * An active requirement the caller can see, or 404 (out of scope looks like missing). Which
   * writes a role may make is the route's `@Roles`; which rows, this scope.
   */
  private async editable(caller: Caller, id: string) {
    const row = await this.prisma.requirement.findFirst({
      where: { AND: [{ id }, requirementScope(caller), { archivedAt: null }] },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
  }

  /**
   * The requirement after a change the caller just made. Read by id: a TL who takes their
   * team off a requirement still gets the result of that change. Columns follow the caller.
   */
  private async read(caller: Caller, id: string): Promise<RequirementResponse> {
    const row = await this.prisma.requirement.findFirstOrThrow({
      where: { id },
      select: requirementSelect(caller),
    });
    return toResponse(row);
  }
}
