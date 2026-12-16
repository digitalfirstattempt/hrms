import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { canManageAssets } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
import { pageArgs } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AssetPage, AssetResponse } from './dto/asset.response.js';
import type { CreateAssetDto } from './dto/create-asset.dto.js';
import type { ListAssetsQuery } from './dto/list-assets.query.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

export const NOT_FOUND_ASSET = 'This asset was not found.';
const NO_ACCESS = 'You do not have permission to manage assets.';
const TAG_TAKEN = 'An asset with this tag already exists.';
const STILL_ASSIGNED =
  'Take this asset back from the person who holds it before you archive it.';

/** The fields of `AssetResponse`, and who holds it now (the one assignment still open). */
const ASSET_SELECT = {
  id: true,
  type: true,
  tag: true,
  serial: true,
  notes: true,
  createdAt: true,
  assignments: {
    where: { returnedOn: null },
    select: { user: { select: { id: true, name: true } } },
    take: 1,
  },
} satisfies Prisma.AssetSelect;

type AssetRow = Prisma.AssetGetPayload<{ select: typeof ASSET_SELECT }>;

function toResponse(row: AssetRow): AssetResponse {
  return {
    id: row.id,
    type: row.type,
    tag: row.tag,
    serial: row.serial,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    holder: row.assignments[0]?.user ?? null,
  };
}

/** The assets list, add and archive are for `ASSET_ROLES`, also when a route forgets `@Roles`. */
function assertMayManage(caller: Caller) {
  if (!canManageAssets(caller.role)) throw new ForbiddenException(NO_ACCESS);
}

/**
 * The company's assets (T-774, F-053, D-105). The list is agency-wide: an asset has an agency (never another's) but no owner or
 * scope column, so the Owner and every Manager see all of it (a Manager's reach is limited when
 * they hand one to a person, in `EmployeeAssetsService`). Archived, never deleted; an asset
 * someone holds cannot be archived.
 */
@Injectable()
export class AssetsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Live assets, newest first. `q` matches tag or serial; `available` filters on whether someone holds it. */
  async list(caller: Caller, query: ListAssetsQuery): Promise<AssetPage> {
    assertMayManage(caller);
    const where: Prisma.AssetWhereInput = {
      ...inAgency(caller),
      archivedAt: null,
      ...(query.type ? { type: query.type } : {}),
      ...(query.available === undefined
        ? {}
        : {
            assignments: query.available
              ? { none: { returnedOn: null } }
              : { some: { returnedOn: null } },
          }),
      ...(query.q
        ? {
            OR: [
              { tag: { contains: query.q, mode: 'insensitive' } },
              { serial: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.asset.findMany({
        where,
        select: ASSET_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.asset.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Adds an asset to stock. The tag is unique among live assets. */
  async create(caller: Caller, dto: CreateAssetDto): Promise<AssetResponse> {
    assertMayManage(caller);
    const taken = await this.prisma.asset.findFirst({
      where: { ...inAgency(caller), tag: dto.tag, archivedAt: null },
      select: { id: true },
    });
    if (taken) throw new ConflictException(TAG_TAKEN);
    try {
      const row = await this.prisma.asset.create({
        data: {
          agencyId: caller.agencyId,
          type: dto.type,
          tag: dto.tag,
          serial: dto.serial ?? null,
          notes: dto.notes ?? null,
          createdById: caller.id,
        },
        select: ASSET_SELECT,
      });
      return toResponse(row);
    } catch (error) {
      // Two adds of one tag at once: the partial unique index lets one through.
      if (isUniqueViolation(error)) throw new ConflictException(TAG_TAKEN);
      throw error;
    }
  }

  /**
   * Archives an asset that nobody holds; records who. The asset row is locked first, the way an
   * assignment locks it, so an archive and an assignment at once cannot both succeed.
   */
  async archive(caller: Caller, id: string): Promise<void> {
    assertMayManage(caller);
    await this.prisma.$transaction(async (tx) => {
      const [asset] = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "assets"
        WHERE "id" = ${id} AND "agencyId" = ${caller.agencyId} AND "archivedAt" IS NULL
        FOR UPDATE`;
      if (!asset) throw new NotFoundException(NOT_FOUND_ASSET);
      const holder = await tx.assetAssignment.findFirst({
        where: { assetId: id, returnedOn: null },
        select: { id: true },
      });
      if (holder) throw new ConflictException(STILL_ASSIGNED);
      await tx.asset.update({
        where: { id, ...inAgency(caller) },
        data: { archivedAt: new Date(), archivedById: caller.id },
      });
    });
  }
}
