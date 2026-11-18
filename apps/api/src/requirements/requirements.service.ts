import { inAgency } from '../common/agency.js';
import {
  applyLinkPath,
  canManageJobApplications,
  CLIENT_NOT_APPROVED_FOR_REQUIREMENT,
  canSeeRequirementFee,
  canSeeRequirementHistory,
  canSeeReplacementDays,
  type RequirementApprovalStatus,
  isOwner,
  MANAGER_ASSIGNABLE_ROLES,
  needsStatusApproval,
  type RequirementPriority,
  type RequirementStatus,
} from '@fa/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import {
  clientScope,
  requirementScope,
  userEditScope,
} from '../common/data-scope.js';
import { createNotifications } from '../common/create-notifications.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { clearOverridesOnPublication } from '../vendor-visibility/clear-overrides.js';
import { clearPayoutTermIn } from './requirement-payout-terms.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { newApplyToken } from '../job-applications/apply-token.js';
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
import type { RejectRequirementDto } from './dto/reject-requirement.dto.js';
import type { SetVendorPublicationDto } from './dto/set-vendor-publication.dto.js';
import type { UpdateRequirementDto } from './dto/update-requirement.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

/**
 * Most people on one requirement (D-015). Assigning past it is refused, so the nested
 * assignment list in every response is bounded and never cut short.
 */
export const MAX_ASSIGNEES = 50;

export const NOT_FOUND = 'This requirement was not found.';

const ALREADY_ASSIGNED = 'This person is already assigned to this requirement.';
const ALREADY_PUBLISHED =
  'This requirement is already published to all vendors.';
const NOT_APPROVED =
  'Get this requirement approved before you publish it to vendors.';
const NOT_SUBMITTABLE =
  'Only a requirement that is not submitted or was rejected can be submitted for approval.';
const NOT_PENDING = 'This requirement is not waiting for approval.';
const OWN_REQUEST = 'Someone else must decide a requirement you submitted.';
const NOT_PUBLISHED = 'This requirement is not published to all vendors.';
const NEEDS_OWNER_APPROVAL =
  'Putting a requirement on hold or closing it needs the Owner to approve. Send a request with a reason.';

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
  applyToken: true,
  approvalStatus: true,
  approvalNote: true,
  _count: { select: { submissions: { where: JOINED_LIVE } } },
  location: true,
  description: true,
  experienceMinYears: true,
  experienceMaxYears: true,
  salaryMinPaise: true,
  salaryMaxPaise: true,
  salaryBasis: true,
  showClientName: true,
  qualification: true,
  ageMin: true,
  ageMax: true,
  gender: true,
  industry: true,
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
    feePercentBp: canSeeRequirementFee(caller.role),
    // A Team Lead reads the days too: they ask to change them (T-1746, D-2360).
    replacementDays: canSeeReplacementDays(caller.role),
  } satisfies Prisma.RequirementSelect;
}

type RequirementRow = Prisma.RequirementGetPayload<{
  select: ReturnType<typeof requirementSelect>;
}>;

function toResponse(
  row: RequirementRow,
  caller: Pick<Caller, 'role'>,
): RequirementResponse {
  const {
    applyToken,
    assignments,
    createdAt,
    archivedAt,
    autoStatusAt,
    _count,
    ...fields
  } = row;
  return {
    ...fields,
    publishedOnWebsite: applyToken !== null,
    applyPath:
      applyToken !== null && canManageJobApplications(caller.role)
        ? applyLinkPath(applyToken)
        : null,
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

/** A range whose minimum is above its maximum (T-1643); the DB CHECK is the backstop. */
export function assertJdRanges(v: {
  experienceMinYears?: number | null;
  experienceMaxYears?: number | null;
  salaryMinPaise?: number | null;
  salaryMaxPaise?: number | null;
  ageMin?: number | null;
  ageMax?: number | null;
}): void {
  const pairs: [
    number | null | undefined,
    number | null | undefined,
    string,
  ][] = [
    [v.experienceMinYears, v.experienceMaxYears, 'experience'],
    [v.salaryMinPaise, v.salaryMaxPaise, 'salary'],
    [v.ageMin, v.ageMax, 'age'],
  ];
  for (const [min, max, name] of pairs) {
    if (min != null && max != null && min > max) {
      throw new BadRequestException(
        `The minimum ${name} cannot be above the maximum.`,
      );
    }
  }
}

/** Publishing on the website makes or ends an apply link: Owner and Manager only, like the apply-link panel (T-1739). */
function assertMayPublish(
  caller: Pick<Caller, 'role'>,
  dto: { publishOnWebsite?: boolean },
): void {
  if (
    dto.publishOnWebsite !== undefined &&
    !canManageJobApplications(caller.role)
  ) {
    throw new ForbiddenException('You do not have permission to do this.');
  }
}

/** Commercials of a JD are for the fee roles only, like the fee (T-1643, D-022). */
function assertCommercialsAllowed(
  caller: Pick<Caller, 'role'>,
  dto: { feePercentBp?: number | null; replacementDays?: number | null },
): void {
  if (
    !canSeeRequirementFee(caller.role) &&
    (dto.feePercentBp !== undefined || dto.replacementDays !== undefined)
  ) {
    throw new ForbiddenException('You do not have permission to do this.');
  }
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
      return { AND: [staff, inAgency(caller)] };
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
    if (query.approval) filters.push({ approvalStatus: query.approval });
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
      items: rows.map((r) => toResponse(r, caller)),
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
    return toResponse(row, caller);
  }

  async create(
    caller: Caller,
    dto: CreateRequirementDto,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<RequirementResponse> {
    const client = await db.client.findFirst({
      where: {
        AND: [{ id: dto.clientId }, clientScope(caller), { archivedAt: null }],
      },
      select: { id: true, approvalStatus: true },
    });
    if (!client) {
      throw new BadRequestException(
        isOwner(caller.role)
          ? 'Choose an active client.'
          : 'Choose an active client that you manage.',
      );
    }
    // No requirement on a client waiting for approval (T-2052, D-2171, Excel FLOW-004).
    if (client.approvalStatus !== 'APPROVED') {
      throw new ConflictException(CLIENT_NOT_APPROVED_FOR_REQUIREMENT);
    }
    assertCommercialsAllowed(caller, dto);
    assertMayPublish(caller, dto);
    assertJdRanges(dto);
    // A new requirement may not start On hold or Closed without the Owner either (T-1734, D-1734).
    if (
      dto.status !== undefined &&
      needsStatusApproval(dto.status) &&
      !isOwner(caller.role)
    ) {
      throw new ForbiddenException(NEEDS_OWNER_APPROVAL);
    }
    const row = await db.requirement.create({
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
        experienceMinYears: dto.experienceMinYears,
        experienceMaxYears: dto.experienceMaxYears,
        salaryMinPaise: dto.salaryMinPaise,
        salaryMaxPaise: dto.salaryMaxPaise,
        salaryBasis: dto.salaryBasis,
        showClientName: dto.showClientName,
        qualification: dto.qualification,
        ageMin: dto.ageMin,
        ageMax: dto.ageMax,
        gender: dto.gender,
        industry: dto.industry,
        feePercentBp: dto.feePercentBp,
        replacementDays: dto.replacementDays,
        approvalStatus: 'NOT_SUBMITTED',
        applyToken: dto.publishOnWebsite ? newApplyToken() : undefined,
        createdById: caller.id,
      },
      select: requirementSelect(caller),
    });
    return toResponse(row, caller);
  }

  async update(
    caller: Caller,
    id: string,
    dto: UpdateRequirementDto,
  ): Promise<RequirementResponse> {
    await this.editable(caller, id);
    assertCommercialsAllowed(caller, dto);
    assertMayPublish(caller, dto);
    const { publishOnWebsite, ...fields } = dto;
    await this.prisma.$transaction(async (tx) => {
      // Row lock: Prisma can't express FOR UPDATE. Two edits at once would otherwise both log
      // the same `from` (the pattern of `ClientsService.update`).
      const [before] = await tx.$queryRaw<
        {
          status: RequirementStatus;
          openings: number;
          priority: RequirementPriority;
          feePaise: number | null;
          replacementDays: number | null;
        }[]
      >`
        SELECT "status", "openings", "priority", "feePaise", "replacementDays" FROM "requirements"
        WHERE "id" = ${id} AND "archivedAt" IS NULL
        FOR UPDATE`;
      if (!before) throw new NotFoundException(NOT_FOUND);
      // Hold and close wait for the Owner's approval (T-1734, D-1734): anyone else asks instead.
      if (
        dto.status !== undefined &&
        dto.status !== before.status &&
        needsStatusApproval(dto.status) &&
        !isOwner(caller.role)
      ) {
        throw new ForbiddenException(NEEDS_OWNER_APPROVAL);
      }
      const stored = await tx.requirement.findUniqueOrThrow({
        where: { id },
        select: {
          experienceMinYears: true,
          experienceMaxYears: true,
          salaryMinPaise: true,
          salaryMaxPaise: true,
          ageMin: true,
          ageMax: true,
          applyToken: true,
        },
      });
      assertJdRanges({ ...stored, ...fields });
      const updated = await tx.requirement.update({
        where: { id },
        // A person's own status edit is theirs: the rule no longer owns it, so it never reopens it (D-162).
        data: {
          ...fields,
          // Yes keeps the link there is, or makes one; No takes it down (T-1739). Left out changes nothing.
          ...(publishOnWebsite === undefined
            ? {}
            : {
                applyToken: publishOnWebsite
                  ? (stored.applyToken ?? newApplyToken())
                  : null,
              }),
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
          replacementDays: true,
        },
      });
      // Only a different status, openings, priority, fee or replacement days is a change worth a row (D-067, D-2360).
      if (
        updated.status !== before.status ||
        updated.openings !== before.openings ||
        updated.priority !== before.priority ||
        updated.feePaise !== before.feePaise ||
        updated.replacementDays !== before.replacementDays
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
            fromReplacementDays: before.replacementDays,
            toReplacementDays: updated.replacementDays,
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
      // Only a released requirement goes out to every vendor; withdrawing is always allowed (D-234).
      const { count } = await tx.requirement.updateMany({
        where: {
          id,
          archivedAt: null,
          publishedToVendors: !dto.published,
          ...(dto.published ? { approvalStatus: 'APPROVED' as const } : {}),
        },
        data: {
          publishedToVendors: dto.published,
          // The head-start window of the visibility rule starts here (T-883, D-360).
          publishedAt: dto.published ? new Date() : null,
        },
      });
      if (count === 0) {
        const now = await tx.requirement.findFirst({
          where: { id },
          select: { approvalStatus: true },
        });
        if (dto.published && now && now.approvalStatus !== 'APPROVED') {
          throw new ConflictException(NOT_APPROVED);
        }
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
      await clearOverridesOnPublication(tx, id, caller.id);
    });
    return this.read(caller, id);
  }

  /**
   * Asks for approval before release (T-837, D-234 to D-236). Allowed while the requirement is not
   * submitted or was rejected. The Owners and the client's Manager, never the caller, get a notice.
   */
  async submitForApproval(
    caller: Caller & { name: string },
    id: string,
  ): Promise<RequirementResponse> {
    await this.editable(caller, id);
    await this.prisma.$transaction(async (tx) => {
      const row = await this.stepApproval(
        tx,
        caller,
        id,
        ['NOT_SUBMITTED', 'REJECTED'],
        'PENDING',
        null,
        NOT_SUBMITTABLE,
      );
      // Key-share locked: an Owner deleted meanwhile (a test teardown on the shared database) would
      // otherwise fail the notice's foreign key and turn the whole submit into a 409 (T-966).
      const people = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "users"
        WHERE "agencyId" = ${caller.agencyId} AND "archivedAt" IS NULL
          AND ("role" = 'BOSS' OR "id" = ${row.managerId})
        FOR KEY SHARE`;
      await createNotifications(
        tx,
        people
          .filter((p) => p.id !== caller.id)
          .map((p) => ({
            userId: p.id,
            kind: 'REQUIREMENT_APPROVAL_ASKED' as const,
            message: `${caller.name} asked you to approve ${row.title} (${row.clientName}).`,
          })),
      );
    });
    return this.read(caller, id);
  }

  /** Approves a requirement waiting for it; the person who submitted it cannot, unless they are the Owner (D-235). */
  async approve(
    caller: Caller & { name: string },
    id: string,
  ): Promise<RequirementResponse> {
    return this.decide(caller, id, 'APPROVED', null);
  }

  /** Rejects it with a reason the submitter reads; they may fix and submit again (D-235). */
  async reject(
    caller: Caller & { name: string },
    id: string,
    dto: RejectRequirementDto,
  ): Promise<RequirementResponse> {
    return this.decide(caller, id, 'REJECTED', dto.reason);
  }

  private async decide(
    caller: Caller & { name: string },
    id: string,
    to: 'APPROVED' | 'REJECTED',
    reason: string | null,
  ): Promise<RequirementResponse> {
    await this.editable(caller, id);
    await this.prisma.$transaction(async (tx) => {
      // Locked first, so the submitter read below is the one that put it in the state `stepApproval` then moves.
      await this.lock(tx, id);
      const submitter = await tx.requirementApprovalChange.findFirst({
        where: { requirementId: id, toStatus: 'PENDING' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { changedById: true },
      });
      if (!isOwner(caller.role) && submitter?.changedById === caller.id) {
        throw new ForbiddenException(OWN_REQUEST);
      }
      const row = await this.stepApproval(
        tx,
        caller,
        id,
        ['PENDING'],
        to,
        reason,
        NOT_PENDING,
      );
      if (submitter && submitter.changedById !== caller.id) {
        const submitterUser = await tx.user.findFirst({
          where: { id: submitter.changedById, archivedAt: null },
          select: { id: true },
        });
        if (submitterUser) {
          await createNotifications(tx, [
            {
              userId: submitterUser.id,
              kind: 'REQUIREMENT_APPROVAL_DECIDED',
              message:
                to === 'APPROVED'
                  ? `${caller.name} approved ${row.title} (${row.clientName}).`
                  : `${caller.name} rejected ${row.title} (${row.clientName}): ${reason}`,
            },
          ]);
        }
      }
    });
    return this.read(caller, id);
  }

  /** Row lock: Prisma can't express FOR UPDATE. Two approval steps at once then run one after the other. */
  private async lock(tx: Prisma.TransactionClient, id: string) {
    const [row] = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "requirements"
      WHERE "id" = ${id} AND "archivedAt" IS NULL
      FOR UPDATE`;
    if (!row) throw new NotFoundException(NOT_FOUND);
  }

  /**
   * One approval step: a guarded `updateMany` on the statuses allowed to move, plus the log row,
   * in the caller's transaction (409 when the status moved meanwhile). Returns the names the notices use.
   */
  private async stepApproval(
    tx: Prisma.TransactionClient,
    caller: Caller,
    id: string,
    from: RequirementApprovalStatus[],
    to: RequirementApprovalStatus,
    note: string | null,
    refusal: string,
  ) {
    await this.lock(tx, id);
    const before = await tx.requirement.findFirst({
      where: { id, archivedAt: null },
      select: {
        approvalStatus: true,
        title: true,
        client: { select: { name: true, managerId: true } },
      },
    });
    if (!before) throw new NotFoundException(NOT_FOUND);
    if (!from.includes(before.approvalStatus)) {
      throw new ConflictException(refusal);
    }
    const { count } = await tx.requirement.updateMany({
      where: { id, archivedAt: null, approvalStatus: before.approvalStatus },
      data: {
        approvalStatus: to,
        approvalNote: to === 'REJECTED' ? note : null,
      },
    });
    if (count === 0) {
      throw new ConflictException(refusal);
    }
    await tx.requirementApprovalChange.create({
      data: {
        requirementId: id,
        fromStatus: before.approvalStatus,
        toStatus: to,
        note,
        changedById: caller.id,
      },
    });
    return {
      title: before.title,
      clientName: before.client.name,
      managerId: before.client.managerId,
    };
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
      await clearPayoutTermIn(tx, id, { userId }, caller.id);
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
   * paginated (D-067). The rows carry the fee, so a role that does not see it (Team Lead) is refused, T-1730.
   */
  async changes(
    caller: Caller,
    id: string,
    query: PaginationQuery,
  ): Promise<RequirementChangePage> {
    if (!canSeeRequirementHistory(caller.role)) {
      throw new ForbiddenException('You do not have permission to do this.');
    }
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
          fromReplacementDays: true,
          toReplacementDays: true,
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
    return toResponse(row, caller);
  }
}
