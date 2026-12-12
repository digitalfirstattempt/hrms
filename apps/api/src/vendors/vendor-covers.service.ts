import { canManage, isOwner } from '@fa/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
import { notifyCover } from '../common/cover-notices.js';
import { peopleScope, vendorScope } from '../common/data-scope.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreateVendorCoverDto,
  VendorCoverPage,
  VendorCoverResponse,
} from './dto/vendor-cover.dto.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;
type Tx = Prisma.TransactionClient;

const NOT_FOUND = 'This vendor was not found.';
const COVER_NOT_FOUND = 'This cover was not found.';
const MANAGER_ONLY = 'Only the Owner or a Manager can set up a cover.';
const CANNOT_END =
  'Only the Owner, a Manager or a recruiter on the cover can end it.';
const NOT_A_RECRUITER =
  'Choose an active recruiter in your team to cover this vendor.';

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

type CoverRow = Prisma.VendorCoverGetPayload<{ select: typeof COVER_SELECT }>;

function toResponse(row: CoverRow): VendorCoverResponse {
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

/** An active recruiter: the only people `vendors.recruiterId` may name (T-1902). */
function mayHoldVendors(user: { role: string; archivedAt: Date | null }) {
  return user.archivedAt === null && user.role === 'RECRUITER';
}

async function lockVendor(tx: Tx, id: string): Promise<void> {
  const [locked] = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "vendors" WHERE "id" = ${id} FOR UPDATE`;
  if (!locked) throw new NotFoundException(NOT_FOUND);
}

/**
 * Temporary cover of a vendor's mapped recruiter (T-2315, D-22315, Excel FLOW-052): another active recruiter is the
 * vendor's recruiter (`vendors.recruiterId`) between two India days, both included, and the recruiter at set-up
 * (`fromUserId`) gets it back the day after. Same shape as the client-manager cover (`ClientCoversService`): guarded status
 * updates under the vendor row lock, run by `VendorCoverRunner`; each swap writes a `vendor_recruiter_changes` row (by
 * whoever set the cover up) and tells the two people (`VENDOR_COVER`). The Owner, or the Manager with the vendor in
 * `vendorScope`, sets one up; the Owner, whoever set it up, or either recruiter ends it early. One PENDING or ACTIVE
 * cover per vendor (409, and a partial unique index behind it).
 */
@Injectable()
export class VendorCoversService {
  private readonly logger = new Logger(VendorCoversService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Covers of a vendor, newest first, for whoever has the vendor in `vendorScope`. */
  async list(
    caller: Caller,
    vendorId: string,
    query: PaginationQuery,
  ): Promise<VendorCoverPage> {
    if (!canManage(caller.role)) throw new ForbiddenException(MANAGER_ONLY);
    const row = await this.prisma.vendor.findFirst({
      where: { AND: [{ id: vendorId }, inAgency(caller), vendorScope(caller)] },
      select: { id: true },
    });
    if (!row) throw new NotFoundException(NOT_FOUND);
    const where: Prisma.VendorCoverWhereInput = { vendorId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.vendorCover.findMany({
        where,
        select: COVER_SELECT,
        orderBy: [{ startsOn: 'desc' }, { id: 'desc' }],
        ...pageArgs(query),
      }),
      this.prisma.vendorCover.count({ where }),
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
    vendorId: string,
    dto: CreateVendorCoverDto,
    now: Date = new Date(),
  ): Promise<VendorCoverResponse> {
    if (!canManage(caller.role)) throw new ForbiddenException(MANAGER_ONLY);
    const vendor = await this.prisma.vendor.findFirst({
      where: {
        AND: [
          { id: vendorId },
          { archivedAt: null },
          inAgency(caller),
          vendorScope(caller),
        ],
      },
      select: { id: true },
    });
    if (!vendor) throw new NotFoundException(NOT_FOUND);
    const today = indiaDay(now);
    if (dto.startsOn < today) {
      throw new BadRequestException('The cover cannot start in the past.');
    }
    if (dto.endsOn < dto.startsOn) {
      throw new BadRequestException(
        'The end date cannot be before the start date.',
      );
    }
    const cover = await this.prisma.user.findFirst({
      where: {
        AND: [
          { id: dto.toUserId },
          peopleScope(caller),
          inAgency(caller),
          { role: 'RECRUITER', archivedAt: null },
        ],
      },
      select: { id: true },
    });
    if (!cover) throw new BadRequestException(NOT_A_RECRUITER);
    const id = await this.prisma.$transaction(async (tx) => {
      await lockVendor(tx, vendorId);
      const { recruiterId, archivedAt } = await tx.vendor.findUniqueOrThrow({
        where: { id: vendorId },
        select: { recruiterId: true, archivedAt: true },
      });
      if (archivedAt) throw new NotFoundException(NOT_FOUND);
      if (recruiterId === null) {
        throw new BadRequestException(
          'This vendor has no recruiter yet. Map it to one before setting up a cover.',
        );
      }
      if (recruiterId === dto.toUserId) {
        throw new BadRequestException(
          'Choose someone other than the recruiter this vendor is mapped to.',
        );
      }
      const open = await tx.vendorCover.count({
        where: { vendorId, status: { in: ['PENDING', 'ACTIVE'] } },
      });
      if (open > 0) {
        throw new ConflictException(
          'This vendor already has a cover. End it before setting up another.',
        );
      }
      const created = await tx.vendorCover.create({
        data: {
          vendorId,
          fromUserId: recruiterId,
          toUserId: dto.toUserId,
          startsOn: toDbDate(dto.startsOn),
          endsOn: toDbDate(dto.endsOn),
          createdById: caller.id,
        },
        select: { id: true },
      });
      if (dto.startsOn <= today) await this.start(tx, created.id);
      return created.id;
    });
    return this.one(id);
  }

  /**
   * Ends a cover now: a waiting one is cancelled, a running one hands the vendor back at once. The Owner, whoever set it
   * up, and the covering and covered recruiter may; for anyone else it is not found.
   */
  async cancel(
    caller: Caller,
    vendorId: string,
    coverId: string,
  ): Promise<VendorCoverResponse> {
    if (!canManage(caller.role) && caller.role !== 'RECRUITER') {
      throw new ForbiddenException(CANNOT_END);
    }
    const involved: Prisma.VendorCoverWhereInput = isOwner(caller.role)
      ? {}
      : {
          OR: [
            { fromUserId: caller.id },
            { toUserId: caller.id },
            { createdById: caller.id },
          ],
        };
    const found = await this.prisma.vendorCover.findFirst({
      where: {
        AND: [{ id: coverId, vendorId, vendor: inAgency(caller) }, involved],
      },
      select: { id: true },
    });
    if (!found) throw new NotFoundException(COVER_NOT_FOUND);
    await this.prisma.$transaction(async (tx) => {
      await lockVendor(tx, vendorId);
      const { status } = await tx.vendorCover.findUniqueOrThrow({
        where: { id: coverId },
        select: { status: true },
      });
      if (status === 'PENDING') {
        await tx.vendorCover.updateMany({
          where: { id: coverId, status: 'PENDING' },
          data: { status: 'CANCELLED' },
        });
      } else if (status === 'ACTIVE') {
        await this.end(tx, coverId, 'CANCELLED');
      } else {
        throw new ConflictException('This cover has already finished.');
      }
    });
    return this.one(coverId);
  }

  /**
   * Called inside the archive transaction of a vendor (it already holds the vendor row lock): cancels every pending
   * cover and ends every active one, handing the vendor back, so no cover is left that the runner could never process.
   */
  async endAllForArchive(tx: Tx, vendorId: string): Promise<void> {
    const live = await tx.vendorCover.findMany({
      where: { vendorId, status: { in: ['PENDING', 'ACTIVE'] } },
      select: { id: true, status: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    for (const { id, status } of live) {
      if (status === 'PENDING') {
        await tx.vendorCover.updateMany({
          where: { id, status: 'PENDING' },
          data: { status: 'CANCELLED' },
        });
      } else {
        await this.end(tx, id, 'CANCELLED');
      }
    }
  }

  /**
   * The runner's tick: hands back every vendor whose cover ended before today and starts every cover whose first day
   * has come. Safe to run twice (each step claims its row with a guarded update).
   */
  async processDue(now: Date = new Date()): Promise<number> {
    const today = toDbDate(indiaDay(now));
    const ending = await this.prisma.vendorCover.findMany({
      where: { status: 'ACTIVE', endsOn: { lt: today } },
      select: { id: true, vendorId: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    const starting = await this.prisma.vendorCover.findMany({
      where: { status: 'PENDING', startsOn: { lte: today } },
      select: { id: true, vendorId: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    let done = 0;
    for (const { id, vendorId } of ending) {
      if (await this.tick(id, vendorId, (tx) => this.end(tx, id, 'ENDED')))
        done += 1;
    }
    for (const { id, vendorId } of starting) {
      if (await this.tick(id, vendorId, (tx) => this.start(tx, id))) done += 1;
    }
    return done;
  }

  /** One due row in its own transaction: a row that throws (e.g. its record was archived) is logged and skipped, never blocking the rest. */
  private async tick(
    id: string,
    vendorId: string,
    step: (tx: Tx) => Promise<void>,
  ): Promise<boolean> {
    try {
      await this.prisma.$transaction(async (tx) => {
        await lockVendor(tx, vendorId);
        await step(tx);
      });
      return true;
    } catch (error) {
      this.logger.error(
        `Cover ${id} could not be processed: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
      return false;
    }
  }

  /**
   * PENDING to ACTIVE: the covering recruiter becomes the vendor's recruiter. A cover that cannot run any more (the vendor
   * was archived or re-mapped since, or the covering person can no longer hold vendors) is cancelled.
   */
  private async start(tx: Tx, id: string): Promise<void> {
    const { count } = await tx.vendorCover.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: 'ACTIVE' },
    });
    if (count === 0) return;
    const cover = await this.moment(tx, id);
    if (
      cover.vendor.archivedAt ||
      cover.vendor.recruiterId !== cover.fromUser.id ||
      !mayHoldVendors(cover.toUser)
    ) {
      await tx.vendorCover.update({
        where: { id },
        data: { status: 'CANCELLED' },
      });
      return;
    }
    await this.handTo(tx, cover, cover.toUser.id);
    await notifyCover(tx, { id, ...cover }, this.subject(cover), 'started');
  }

  /** ACTIVE to `final`: hands the vendor back if the covering recruiter still holds it and the original still may. */
  private async end(
    tx: Tx,
    id: string,
    final: 'ENDED' | 'CANCELLED',
  ): Promise<void> {
    const { count } = await tx.vendorCover.updateMany({
      where: { id, status: 'ACTIVE' },
      data: { status: final },
    });
    if (count === 0) return;
    const cover = await this.moment(tx, id);
    if (
      cover.vendor.recruiterId === cover.toUser.id &&
      mayHoldVendors(cover.fromUser)
    ) {
      await this.handTo(tx, cover, cover.fromUser.id);
    }
    await notifyCover(tx, { id, ...cover }, this.subject(cover), 'ended');
  }

  private moment(tx: Tx, id: string) {
    const person = {
      select: { id: true, name: true, role: true, archivedAt: true },
    } as const;
    return tx.vendorCover.findUniqueOrThrow({
      where: { id },
      select: {
        endsOn: true,
        createdById: true,
        fromUser: person,
        toUser: person,
        vendor: {
          select: { id: true, name: true, recruiterId: true, archivedAt: true },
        },
      },
    });
  }

  /** Sets the vendor's recruiter and writes the `vendor_recruiter_changes` row, guarded on the recruiter just read. */
  private async handTo(
    tx: Tx,
    cover: Awaited<ReturnType<VendorCoversService['moment']>>,
    recruiterId: string,
  ): Promise<void> {
    const { vendor } = cover;
    const { count } = await tx.vendor.updateMany({
      where: { id: vendor.id, recruiterId: vendor.recruiterId },
      data: { recruiterId },
    });
    if (count === 0) return;
    await tx.vendorRecruiterChange.create({
      data: {
        vendorId: vendor.id,
        fromRecruiterId: vendor.recruiterId,
        toRecruiterId: recruiterId,
        changedById: cover.createdById,
      },
    });
  }

  private subject(cover: Awaited<ReturnType<VendorCoversService['moment']>>) {
    return { kind: 'VENDOR_COVER' as const, name: cover.vendor.name };
  }

  private async one(id: string): Promise<VendorCoverResponse> {
    return toResponse(
      await this.prisma.vendorCover.findUniqueOrThrow({
        where: { id },
        select: COVER_SELECT,
      }),
    );
  }
}
