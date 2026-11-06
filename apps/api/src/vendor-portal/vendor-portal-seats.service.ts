import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  Prisma,
  VendorSeatEventKind,
} from '../generated/prisma/client.js';
import { isStaffEmail, isVendorLoginEmail } from '../auth/login-identity.js';
import { hashPassword } from '../auth/password.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { pageArgs } from '../common/pagination.query.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ListVendorSeatsQuery } from './dto/list-vendor-seats.query.js';
import type {
  CreateVendorSeatDto,
  ResetVendorSeatPasswordDto,
} from './dto/vendor-seat.dto.js';
import type {
  VendorSeatPage,
  VendorSeatResponse,
} from './dto/vendor-seat.response.js';

/** Most seats (on or off) one vendor may have. */
export const MAX_VENDOR_SEATS = 25;
export const SEAT_LIMIT = `A vendor can have at most ${MAX_VENDOR_SEATS} recruiter seats.`;
export const SEAT_EMAIL_TAKEN = 'This email is already used for a login.';
const SEAT_NOT_FOUND = 'This recruiter seat was not found.';

const SEAT_SELECT = {
  id: true,
  name: true,
  email: true,
  disabledAt: true,
  createdAt: true,
  _count: { select: { candidatesSubmitted: { where: { archivedAt: null } } } },
} satisfies Prisma.VendorUserSelect;

type SeatRow = Prisma.VendorUserGetPayload<{ select: typeof SEAT_SELECT }>;

function toResponse(row: SeatRow): VendorSeatResponse {
  return {
    id: row.id,
    name: row.name ?? '',
    email: row.email,
    disabled: row.disabledAt !== null,
    submissionsCount: row._count.candidatesSubmitted,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * The vendor's recruiter seats (T-886, D-369), managed by its main login only (the controller has no
 * `@VendorSeatAllowed()`, so a seat is refused). Every query is limited to the signed-in vendor's own non-main logins; the
 * vendor id comes from the session, never the request. A seat's sessions end when its password is
 * reset or it is switched off or on (the write moves `updatedAt`, the session's `ver`).
 */
@Injectable()
export class VendorPortalSeatsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    vendor: VendorSession,
    query: ListVendorSeatsQuery,
  ): Promise<VendorSeatPage> {
    const where: Prisma.VendorUserWhereInput = {
      vendorId: vendor.id,
      isMain: false,
      ...(query.q && {
        OR: [
          { name: { contains: query.q, mode: 'insensitive' } },
          { email: { contains: query.q, mode: 'insensitive' } },
        ],
      }),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.vendorUser.findMany({
        where,
        select: SEAT_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.vendorUser.count({ where }),
    ]);
    return {
      items: rows.map(toResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async create(
    vendor: VendorSession,
    dto: CreateVendorSeatDto,
  ): Promise<VendorSeatResponse> {
    if (
      (await isStaffEmail(this.prisma, dto.email)) ||
      (await isVendorLoginEmail(this.prisma, dto.email))
    ) {
      throw new ConflictException(SEAT_EMAIL_TAKEN);
    }
    const passwordHash = await hashPassword(dto.password);
    try {
      return await this.prisma.$transaction(async (tx) => {
        // The vendor row is the lock that keeps the seat limit exact.
        await tx.$queryRaw`SELECT "id" FROM "vendors" WHERE "id" = ${vendor.id} FOR UPDATE`;
        const count = await tx.vendorUser.count({
          where: { vendorId: vendor.id, isMain: false },
        });
        if (count >= MAX_VENDOR_SEATS) throw new ConflictException(SEAT_LIMIT);
        const seat = await tx.vendorUser.create({
          data: {
            vendorId: vendor.id,
            email: dto.email,
            name: dto.name,
            passwordHash,
            isMain: false,
            createdByVendorUserId: vendor.userId,
          },
          select: SEAT_SELECT,
        });
        await tx.vendorSeatEvent.create({
          data: { seatId: seat.id, actorId: vendor.userId, kind: 'CREATED' },
        });
        return toResponse(seat);
      });
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(SEAT_EMAIL_TAKEN);
      throw error;
    }
  }

  async resetPassword(
    vendor: VendorSession,
    id: string,
    dto: ResetVendorSeatPasswordDto,
  ): Promise<VendorSeatResponse> {
    return this.change(vendor, id, 'PASSWORD_RESET', {
      passwordHash: await hashPassword(dto.password),
    });
  }

  disable(vendor: VendorSession, id: string): Promise<VendorSeatResponse> {
    return this.change(vendor, id, 'DISABLED', { disabledAt: new Date() });
  }

  enable(vendor: VendorSession, id: string): Promise<VendorSeatResponse> {
    return this.change(vendor, id, 'ENABLED', { disabledAt: null });
  }

  /** The write and its audit row are one transaction; a seat of another vendor is a 404 and writes nothing. */
  private async change(
    vendor: VendorSession,
    id: string,
    kind: VendorSeatEventKind,
    data: Prisma.VendorUserUpdateManyMutationInput,
  ): Promise<VendorSeatResponse> {
    const where = { id, vendorId: vendor.id, isMain: false };
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.vendorUser.updateMany({ where, data });
      if (result.count === 0) throw new NotFoundException(SEAT_NOT_FOUND);
      await tx.vendorSeatEvent.create({
        data: { seatId: id, actorId: vendor.userId, kind },
      });
      return toResponse(
        await tx.vendorUser.findFirstOrThrow({ where, select: SEAT_SELECT }),
      );
    });
  }
}
