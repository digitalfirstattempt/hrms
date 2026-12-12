import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { canManageAssets, canReadEmployeeAssets } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { userEditScope } from '../common/data-scope.js';
import {
  fromDbDate,
  indiaDay,
  sentenceDay,
  toDbDate,
} from '../common/date-only.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { NOT_FOUND_ASSET } from './assets.service.js';
import type { AssignAssetDto } from './dto/assign-asset.dto.js';
import type {
  AssetAssignmentPage,
  AssetAssignmentResponse,
} from './dto/asset-assignment.response.js';
import type { ReturnAssetDto } from './dto/return-asset.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const NOT_FOUND_PERSON = 'This person was not found.';
const NOT_FOUND_ASSIGNMENT = 'This assignment was not found.';
const NO_ACCESS = "You do not have permission to see this person's assets.";
const NO_WRITE = 'You do not have permission to assign assets.';
const ALREADY_RETURNED = 'This asset was already taken back.';
/** The sentence when the partial unique index, not the check, caught a second assignment. */
const ASSIGNED_JUST_NOW =
  'This asset was just assigned to someone else. Take it back before you assign it again.';

/** The fields of `AssetAssignmentResponse`. */
const ASSIGNMENT_SELECT = {
  id: true,
  fromDate: true,
  returnedOn: true,
  createdAt: true,
  returnedAt: true,
  asset: { select: { id: true, type: true, tag: true, serial: true } },
  assignedBy: { select: { id: true, name: true } },
  returnedBy: { select: { id: true, name: true } },
} satisfies Prisma.AssetAssignmentSelect;

type AssignmentRow = Prisma.AssetAssignmentGetPayload<{
  select: typeof ASSIGNMENT_SELECT;
}>;

function toResponse(row: AssignmentRow): AssetAssignmentResponse {
  return {
    id: row.id,
    asset: row.asset,
    fromDate: fromDbDate(row.fromDate),
    returnedOn: fromDbDate(row.returnedOn),
    assignedAt: row.createdAt.toISOString(),
    assignedBy: row.assignedBy,
    returnedAt: row.returnedAt?.toISOString() ?? null,
    returnedBy: row.returnedBy,
  };
}

/** A business day a caller typed must not be in the future (India time). */
function assertNotFuture(day: string, what: string, today: string) {
  if (day > today) {
    throw new BadRequestException(`The ${what} can't be in the future.`);
  }
}

/**
 * Who holds what (T-774, F-053, D-105). Reading is `canReadEmployeeAssets` (Owner and Managers,
 * everyone their own; 403 for anyone else before a lookup). Assigning and taking back are the
 * Owner and Managers, for people in `userEditScope` (a Manager's chain of team leads and recruiters;
 * outside it is a 404). The assignment row is its own log: who gave it out and when, who took it
 * back and when. An asset has at most one open assignment: the asset row is locked `FOR UPDATE`
 * while it is checked and written, and a partial unique index on the open rows backs it up.
 */
@Injectable()
export class EmployeeAssetsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The person's assignments, the ones they hold first, then newest. */
  async list(
    caller: Caller,
    employeeId: string,
    query: PaginationQuery,
  ): Promise<AssetAssignmentPage> {
    if (!canReadEmployeeAssets(caller, employeeId)) {
      throw new ForbiddenException(NO_ACCESS);
    }
    await this.assertPerson(caller, employeeId, { read: true });
    const where: Prisma.AssetAssignmentWhereInput = {
      userId: employeeId,
      ...(query.q
        ? {
            asset: {
              OR: [
                { tag: { contains: query.q, mode: 'insensitive' } },
                { serial: { contains: query.q, mode: 'insensitive' } },
              ],
            },
          }
        : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.assetAssignment.findMany({
        where,
        select: ASSIGNMENT_SELECT,
        orderBy: [
          { returnedOn: { sort: 'asc', nulls: 'first' } },
          { fromDate: 'desc' },
          { createdAt: 'desc' },
          { id: 'asc' },
        ],
        ...pageArgs(query),
      }),
      this.prisma.assetAssignment.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Gives an asset to an active person in the caller's scope. A held asset is a 409. */
  async assign(
    caller: Caller,
    employeeId: string,
    dto: AssignAssetDto,
  ): Promise<AssetAssignmentResponse> {
    this.assertMayWrite(caller);
    await this.assertPerson(caller, employeeId, { read: false, active: true });
    const today = indiaDay(new Date());
    const fromDate = dto.fromDate ?? today;
    assertNotFuture(fromDate, 'assigned date', today);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const [asset] = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "assets"
          WHERE "id" = ${dto.assetId} AND "agencyId" = ${caller.agencyId} AND "archivedAt" IS NULL
          FOR UPDATE`;
        if (!asset) throw new NotFoundException(NOT_FOUND_ASSET);
        const holder = await tx.assetAssignment.findFirst({
          where: { assetId: dto.assetId, returnedOn: null },
          select: { user: { select: { name: true } } },
        });
        if (holder) {
          throw new ConflictException(
            `This asset is already assigned to ${holder.user.name}. Take it back before you assign it again.`,
          );
        }
        const row = await tx.assetAssignment.create({
          data: {
            assetId: dto.assetId,
            userId: employeeId,
            fromDate: toDbDate(fromDate),
            assignedById: caller.id,
          },
          select: ASSIGNMENT_SELECT,
        });
        return toResponse(row);
      });
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(ASSIGNED_JUST_NOW);
      throw error;
    }
  }

  /** Takes an asset back from the person (an archived person too, so a leaver's laptop can come back). */
  async takeBack(
    caller: Caller,
    employeeId: string,
    assignmentId: string,
    dto: ReturnAssetDto,
  ): Promise<AssetAssignmentResponse> {
    this.assertMayWrite(caller);
    await this.assertPerson(caller, employeeId, { read: false });
    const current = await this.prisma.assetAssignment.findFirst({
      where: { id: assignmentId, userId: employeeId },
      select: { fromDate: true, returnedOn: true },
    });
    if (!current) throw new NotFoundException(NOT_FOUND_ASSIGNMENT);
    if (current.returnedOn) throw new ConflictException(ALREADY_RETURNED);
    const today = indiaDay(new Date());
    const returnedOn = dto.returnedOn ?? today;
    assertNotFuture(returnedOn, 'return date', today);
    const from = fromDbDate(current.fromDate);
    if (returnedOn < from) {
      throw new BadRequestException(
        `The return date can't be before it was assigned (${sentenceDay(from)}).`,
      );
    }
    // Guarded on `returnedOn IS NULL`: a second take-back, or one that lost a race, finds nothing.
    const { count } = await this.prisma.assetAssignment.updateMany({
      where: { id: assignmentId, userId: employeeId, returnedOn: null },
      data: {
        returnedOn: toDbDate(returnedOn),
        returnedById: caller.id,
        returnedAt: new Date(),
      },
    });
    if (count === 0) throw new ConflictException(ALREADY_RETURNED);
    const row = await this.prisma.assetAssignment.findUniqueOrThrow({
      where: { id: assignmentId },
      select: ASSIGNMENT_SELECT,
    });
    return toResponse(row);
  }

  /** Assign and take back are for `ASSET_ROLES` only, also when a route forgets `@Roles`. */
  private assertMayWrite(caller: Caller) {
    if (!canManageAssets(caller.role)) throw new ForbiddenException(NO_WRITE);
  }

  /**
   * 404 unless the person exists and the caller reaches them: the Owner anyone, a Manager their
   * `userEditScope` chain, and on a read anyone their own record. A write also needs an active
   * person when `active` is set. The scope joins with `AND`, never inside `OR`.
   */
  private async assertPerson(
    caller: Caller,
    employeeId: string,
    opts: { read: boolean; active?: boolean },
  ) {
    const reach: Prisma.UserWhereInput =
      opts.read && caller.id === employeeId ? {} : userEditScope(caller);
    const person = await this.prisma.user.findFirst({
      where: {
        AND: [
          { id: employeeId },
          reach,
          ...(opts.active ? [{ archivedAt: null }] : []),
        ],
      },
      select: { id: true },
    });
    if (!person) throw new NotFoundException(NOT_FOUND_PERSON);
  }
}
