import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { requirementScope, vendorScope } from '../common/data-scope.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { assertVendorApproved } from './vendor-verification.service.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { clearPayoutTermIn } from '../requirements/requirement-payout-terms.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  VendorRequirementPage,
  VendorRequirementResponse,
} from './dto/vendor-requirement.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'reportsToId' | 'agencyId'>;

const VENDOR_NOT_FOUND = 'This vendor was not found.';
const REQUIREMENT_NOT_FOUND = 'This requirement was not found.';
const NOT_ASSIGNED = 'This requirement is not shared with this vendor.';
export const ALREADY_ASSIGNED =
  'This requirement is already shared with this vendor.';

/** A shared requirement with this vendor's current answer on it (at most one row, T-1694). */
function assignmentSelect(vendorId: string) {
  return {
    createdAt: true,
    requirement: {
      select: {
        id: true,
        code: true,
        title: true,
        location: true,
        status: true,
        client: { select: { id: true, name: true } },
        vendorResponses: { where: { vendorId }, select: { response: true } },
      },
    },
  } satisfies Prisma.VendorRequirementSelect;
}

type AssignmentRow = Prisma.VendorRequirementGetPayload<{
  select: ReturnType<typeof assignmentSelect>;
}>;

function toResponse(row: AssignmentRow): VendorRequirementResponse {
  const { vendorResponses, ...requirement } = row.requirement;
  return {
    ...requirement,
    response: vendorResponses[0]?.response ?? null,
    assignedAt: row.createdAt.toISOString(),
  };
}

/**
 * The requirements shared with a vendor, for staff (T-705, D-051). Owner and Manager only (the
 * route's `@Roles`): the vendor must be an active one in `vendorScope`, and the requirement an
 * active one in `requirementScope`, so a Manager shares only the jobs of their own clients with
 * their own vendors. Either one outside the scope is 404. Sharing is a link row; unsharing deletes
 * it (as `RequirementAssignment`).
 */
@Injectable()
export class VendorRequirementsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The requirements shared with a vendor the caller may see, that the caller may also see. */
  async list(
    caller: Caller,
    vendorId: string,
    query: PaginationQuery,
  ): Promise<VendorRequirementPage> {
    await this.vendor(caller, vendorId, { archived: true });
    const contains = query.q
      ? ({ contains: query.q, mode: 'insensitive' } as const)
      : undefined;
    const where: Prisma.VendorRequirementWhereInput = {
      vendorId,
      requirement: {
        AND: [
          requirementScope(caller),
          { archivedAt: null },
          ...(contains
            ? [
                {
                  OR: [{ title: contains }, { client: { name: contains } }],
                },
              ]
            : []),
        ],
      },
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.vendorRequirement.findMany({
        where,
        select: assignmentSelect(vendorId),
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.vendorRequirement.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Shares a requirement with a vendor. A second time is 409. */
  async assign(
    caller: Caller,
    vendorId: string,
    requirementId: string,
  ): Promise<VendorRequirementResponse> {
    await this.vendor(caller, vendorId);
    await assertVendorApproved(this.prisma, vendorId);
    const requirement = await this.prisma.requirement.findFirst({
      where: {
        AND: [
          { id: requirementId },
          requirementScope(caller),
          { archivedAt: null },
        ],
      },
      select: { id: true },
    });
    if (!requirement) throw new NotFoundException(REQUIREMENT_NOT_FOUND);
    const existing = await this.prisma.vendorRequirement.findUnique({
      where: { vendorId_requirementId: { vendorId, requirementId } },
      select: { id: true },
    });
    if (existing) throw new ConflictException(ALREADY_ASSIGNED);
    try {
      const row = await this.prisma.vendorRequirement.create({
        data: { vendorId, requirementId, assignedById: caller.id },
        select: assignmentSelect(vendorId),
      });
      return toResponse(row);
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(ALREADY_ASSIGNED);
      throw error;
    }
  }

  /** Stops sharing a requirement with a vendor. Returns what was removed. */
  async unassign(
    caller: Caller,
    vendorId: string,
    requirementId: string,
  ): Promise<VendorRequirementResponse> {
    await this.vendor(caller, vendorId);
    const row = await this.prisma.vendorRequirement.findFirst({
      where: {
        vendorId,
        requirementId,
        requirement: { AND: [requirementScope(caller), { archivedAt: null }] },
      },
      select: { id: true, ...assignmentSelect(vendorId) },
    });
    if (!row) throw new NotFoundException(NOT_ASSIGNED);
    // `deleteMany` so a second click (already gone) is a 404 above, never a Prisma error here.
    await this.prisma.$transaction(async (tx) => {
      await tx.vendorRequirement.deleteMany({ where: { id: row.id } });
      await clearPayoutTermIn(tx, requirementId, { vendorId }, caller.id);
    });
    return toResponse(row);
  }

  /** A vendor in the caller's scope (active unless `archived`), or 404. */
  private async vendor(
    caller: Caller,
    id: string,
    options: { archived?: boolean } = {},
  ) {
    const vendor = await this.prisma.vendor.findFirst({
      where: {
        AND: [
          { id },
          vendorScope(caller),
          ...(options.archived ? [] : [{ archivedAt: null }]),
        ],
      },
      select: { id: true },
    });
    if (!vendor) throw new NotFoundException(VENDOR_NOT_FOUND);
    return vendor;
  }
}
