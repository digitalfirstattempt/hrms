import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isVendorApproved } from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { inAgency } from '../common/agency.js';
import { peopleScope, vendorScope } from '../common/data-scope.js';
import { pageArgs, type PaginationQuery } from '../common/pagination.query.js';
import { PERSON_SELECT } from '../common/person-summary.response.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { SetVendorRecruiterDto } from './dto/vendor-recruiter.dto.js';
import type {
  MappedVendorPage,
  RecruiterVendorCountPage,
  VendorRecruiterResponse,
} from './dto/vendor-recruiter.response.js';

type Caller = Pick<SessionUser, 'id' | 'role' | 'agencyId'>;

const NOT_FOUND = 'This vendor was not found.';
const NOT_A_RECRUITER =
  'Choose an active recruiter in your team to map this vendor to.';
const NOT_APPROVED =
  'Only an approved vendor can be mapped to a recruiter. Approve its onboarding first.';
const CHANGED =
  'This vendor was changed by someone else. Reload and try again.';

/**
 * Vendor to recruiter mapping (T-1902, Excel ORG-042, ORG-044, NEW-005; D-1735). A vendor has at most one recruiter
 * (`vendors.recruiterId`). The Owner and a Manager (for the vendors in their `vendorScope`) set it; a Manager may name
 * only recruiters in their own `peopleScope`. Every change writes a `vendor_recruiter_changes` row in the same
 * transaction. The recruiter at the moment a vendor submits a candidate is copied onto the candidate
 * (`candidates.vendorRecruiterId`), so a later re-mapping never moves earlier applications. New vendor candidates and
 * submissions are also owned by that recruiter when they may hold them (T-2338, D-22338). A recruiter reads only the
 * vendors mapped to them (`mine`); `vendorScope` itself is unchanged.
 */
@Injectable()
export class VendorRecruitersService {
  constructor(private readonly prisma: PrismaService) {}

  /** Maps the vendor to a recruiter, or takes the mapping off (`recruiterId` null). */
  async set(
    caller: Caller,
    vendorId: string,
    dto: SetVendorRecruiterDto,
  ): Promise<VendorRecruiterResponse> {
    const vendor = await this.prisma.vendor.findFirst({
      where: {
        AND: [{ id: vendorId }, vendorScope(caller), { archivedAt: null }],
      },
      select: { id: true, verificationStatus: true },
    });
    if (!vendor) throw new NotFoundException(NOT_FOUND);
    if (dto.recruiterId !== null) {
      if (!isVendorApproved(vendor.verificationStatus)) {
        throw new BadRequestException(NOT_APPROVED);
      }
      await this.assertRecruiter(caller, dto.recruiterId);
    }
    return this.prisma.$transaction(async (tx) => {
      // Row lock, then the scope again on the locked row: a vendor archived or moved in between is 404.
      const [before] = await tx.$queryRaw<{ recruiterId: string | null }[]>`
        SELECT "recruiterId" FROM "vendors"
        WHERE "id" = ${vendorId} AND "archivedAt" IS NULL
        FOR UPDATE`;
      if (!before) throw new NotFoundException(NOT_FOUND);
      const stillInScope = await tx.vendor.count({
        where: { AND: [{ id: vendorId }, vendorScope(caller)] },
      });
      if (stillInScope === 0) throw new NotFoundException(NOT_FOUND);
      if (before.recruiterId !== dto.recruiterId) {
        const { count } = await tx.vendor.updateMany({
          where: { id: vendorId, recruiterId: before.recruiterId },
          data: { recruiterId: dto.recruiterId },
        });
        if (count === 0) throw new ConflictException(CHANGED);
        await tx.vendorRecruiterChange.create({
          data: {
            vendorId,
            fromRecruiterId: before.recruiterId,
            toRecruiterId: dto.recruiterId,
            changedById: caller.id,
          },
        });
      }
      const row = await tx.vendor.findUniqueOrThrow({
        where: { id: vendorId },
        select: { id: true, recruiter: { select: PERSON_SELECT } },
      });
      return { vendorId: row.id, recruiter: row.recruiter };
    });
  }

  /**
   * The recruiters the caller may map to, each with how many of the caller's vendors they hold, by name; plus how many
   * of those vendors are unmapped. The counts follow `vendorScope`, so a Manager sees their own vendors' numbers.
   */
  async counts(
    caller: Caller,
    query: PaginationQuery,
  ): Promise<RecruiterVendorCountPage> {
    const vendorWhere: Prisma.VendorWhereInput = {
      AND: [vendorScope(caller), { archivedAt: null }],
    };
    const where = this.recruiterWhere(caller);
    const [rows, total, unmappedCount] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: {
          ...PERSON_SELECT,
          _count: { select: { mappedVendors: { where: vendorWhere } } },
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.user.count({ where }),
      this.prisma.vendor.count({
        where: { AND: [vendorWhere, { recruiterId: null }] },
      }),
    ]);
    return {
      items: rows.map(({ _count, ...recruiter }) => ({
        recruiter,
        vendorCount: _count.mappedVendors,
      })),
      total,
      unmappedCount,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * The vendors mapped to the signed-in recruiter, with what those vendors' candidates (submitted while mapped to this
   * recruiter) have reached. The recruiter id is the session's, never a parameter.
   */
  async mine(
    caller: Caller,
    query: PaginationQuery,
  ): Promise<MappedVendorPage> {
    const where: Prisma.VendorWhereInput = {
      ...inAgency(caller),
      recruiterId: caller.id,
      archivedAt: null,
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.vendor.findMany({
        where,
        select: { id: true, code: true, name: true, city: true, status: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.vendor.count({ where }),
    ]);
    const ids = rows.map((row) => row.id);
    const counts = new Map<
      string,
      {
        candidates: number;
        submissions: number;
        interviews: number;
        selections: number;
        joinings: number;
      }
    >();
    if (ids.length > 0) {
      const found = await this.prisma.$queryRaw<
        {
          vendorId: string;
          candidates: number;
          submissions: number;
          interviews: number;
          selections: number;
          joinings: number;
        }[]
      >`
        SELECT c."vendorId" AS "vendorId",
          COUNT(DISTINCT c."id")::int AS "candidates",
          COUNT(DISTINCT s."id")::int AS "submissions",
          COUNT(DISTINCT i."id")::int AS "interviews",
          COUNT(DISTINCT s."id") FILTER (WHERE s."stage"::text IN ('SELECTED', 'JOINED'))::int AS "selections",
          COUNT(DISTINCT s."id") FILTER (WHERE s."stage"::text = 'JOINED')::int AS "joinings"
        FROM "candidates" c
        LEFT JOIN "submissions" s ON s."candidateId" = c."id" AND s."archivedAt" IS NULL
          AND EXISTS (SELECT 1 FROM "requirements" r WHERE r."id" = s."requirementId" AND r."archivedAt" IS NULL)
        LEFT JOIN "interviews" i ON i."submissionId" = s."id" AND i."status" <> 'CANCELLED'
        WHERE c."vendorRecruiterId" = ${caller.id}
          AND c."agencyId" = ${caller.agencyId}
          AND c."archivedAt" IS NULL
          AND c."vendorId" IN (${Prisma.join(ids)})
        GROUP BY c."vendorId"`;
      for (const row of found) counts.set(row.vendorId, row);
    }
    return {
      items: rows.map((row) => ({
        ...row,
        candidates: counts.get(row.id)?.candidates ?? 0,
        submissions: counts.get(row.id)?.submissions ?? 0,
        interviews: counts.get(row.id)?.interviews ?? 0,
        selections: counts.get(row.id)?.selections ?? 0,
        joinings: counts.get(row.id)?.joinings ?? 0,
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Active recruiters the caller may name: in their `peopleScope` and in their agency. */
  private recruiterWhere(caller: Caller): Prisma.UserWhereInput {
    return {
      AND: [
        peopleScope(caller),
        inAgency(caller),
        { role: 'RECRUITER', archivedAt: null },
      ],
    };
  }

  private async assertRecruiter(caller: Caller, id: string): Promise<void> {
    const found = await this.prisma.user.findFirst({
      where: { AND: [{ id }, this.recruiterWhere(caller)] },
      select: { id: true },
    });
    if (!found) throw new BadRequestException(NOT_A_RECRUITER);
  }
}
