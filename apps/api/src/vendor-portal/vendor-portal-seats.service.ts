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
import { openOfSeat } from '../vendors/vendor-caps.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ListVendorSeatsQuery } from './dto/list-vendor-seats.query.js';
import type {
  CreateVendorSeatDto,
  ResetVendorSeatPasswordDto,
  SetVendorSeatCapDto,
} from './dto/vendor-seat.dto.js';
import type {
  VendorSeatPage,
  VendorSeatResponse,
} from './dto/vendor-seat.response.js';

/** Most seats (on or off) one vendor may have. */
export const MAX_VENDOR_SEATS = 25;
export const SEAT_LIMIT = `A vendor can have at most ${MAX_VENDOR_SEATS} recruiter seats.`;
export const SEAT_EMAIL_TAKEN = 'This email is already used for a login.';
export const SEAT_NOT_FOUND = 'This recruiter seat was not found.';

export const SEAT_SELECT = {
  id: true,
  name: true,
  email: true,
  disabledAt: true,
  maxOpenSubmissions: true,
  createdAt: true,
  _count: { select: { candidatesSubmitted: { where: { archivedAt: null } } } },
} satisfies Prisma.VendorUserSelect;

type SeatRow = Prisma.VendorUserGetPayload<{ select: typeof SEAT_SELECT }>;

/** Open submissions per seat (the vendor's open rule, T-880, on the seat's own candidates); at most 25 seats a vendor. */
export async function openCounts(
  db: Prisma.TransactionClient | PrismaService,
  vendorId: string,
  seatIds: string[],
): Promise<Map<string, number>> {
  const counts = await Promise.all(
    seatIds.map((id) =>
      db.submission.count({ where: openOfSeat(vendorId, id) }),
    ),
  );
  return new Map(seatIds.map((id, i) => [id, counts[i]]));
}

export function toSeatResponse(row: SeatRow, open: number): VendorSeatResponse {
  return {
    id: row.id,
    name: row.name ?? '',
    email: row.email,
    disabled: row.disabledAt !== null,
    submissionsCount: row._count.candidatesSubmitted,
    openSubmissions: open,
    maxOpenSubmissions: row.maxOpenSubmissions,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * The vendor's recruiter seats (T-886, D-369), managed by its main login only (the controller has no
 * `@VendorSeatAllowed()`, so a seat is refused). Every query is limited to the signed-in vendor's own non-main logins; the
 * vendor id comes from the session, never the request. A seat's sessions end when its password is
 * reset or it is switched off or on (the write moves `updatedAt`, the session's `ver`). A limit change keeps them (T-2398).
 */
@Injectable()
export class VendorPortalSeatsService {
  constructor(private readonly prisma: PrismaService) {}

  list(
    vendor: VendorSession,
    query: ListVendorSeatsQuery,
  ): Promise<VendorSeatPage> {
    return listSeats(this.prisma, vendor.id, query);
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
            maxOpenSubmissions: dto.maxOpenSubmissions ?? null,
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
        return toSeatResponse(seat, 0);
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

  /** Sets or clears the seat's open-submission cap (T-1141, D-903). It keeps `updatedAt`, so the recruiter stays signed in (T-2398). */
  setCap(
    vendor: VendorSession,
    id: string,
    dto: SetVendorSeatCapDto,
  ): Promise<VendorSeatResponse> {
    return this.change(vendor, id, 'CAP_CHANGED', {
      maxOpenSubmissions: dto.maxOpenSubmissions,
    });
  }

  /** A seat of another vendor is a 404 and writes nothing. */
  private change(
    vendor: VendorSession,
    id: string,
    kind: VendorSeatEventKind,
    data: Prisma.VendorUserUpdateManyMutationInput,
  ): Promise<VendorSeatResponse> {
    return this.prisma.$transaction((tx) =>
      changeSeat(
        tx,
        { id, vendorId: vendor.id },
        { actorId: vendor.userId },
        kind,
        data,
      ),
    );
  }
}

/** A vendor's seats (its non-main logins), newest first, one page. Shared by the portal and the staff view (T-1140). */
export async function listSeats(
  prisma: PrismaService,
  vendorId: string,
  query: ListVendorSeatsQuery,
): Promise<VendorSeatPage> {
  const where: Prisma.VendorUserWhereInput = {
    vendorId,
    isMain: false,
    ...(query.q && {
      OR: [
        { name: { contains: query.q, mode: 'insensitive' } },
        { email: { contains: query.q, mode: 'insensitive' } },
      ],
    }),
  };
  const [rows, total] = await prisma.$transaction([
    prisma.vendorUser.findMany({
      where,
      select: SEAT_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      ...pageArgs(query),
    }),
    prisma.vendorUser.count({ where }),
  ]);
  const open = await openCounts(
    prisma,
    vendorId,
    rows.map((r) => r.id),
  );
  return {
    items: rows.map((r) => toSeatResponse(r, open.get(r.id) ?? 0)),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

/** Who made a seat change: the vendor's main login, or a staff user (T-1140, D-430). */
export type SeatActor = { actorId: string } | { staffActorId: string };

/**
 * The one writer of a seat change and its `vendor_seat_events` row, inside the caller's transaction (T-886, T-1140). A
 * seat that is not the vendor's own non-main login matches nothing: 404. A password reset or a switch off or on moves
 * `updatedAt`, which ends the seat's sessions. A cap change locks the row and writes its `updatedAt` back unchanged, so
 * its sessions go on (T-2398).
 */
export async function changeSeat(
  tx: Prisma.TransactionClient,
  seat: { id: string; vendorId: string },
  actor: SeatActor,
  kind: VendorSeatEventKind,
  data: Prisma.VendorUserUpdateManyMutationInput,
): Promise<VendorSeatResponse> {
  const where = { id: seat.id, vendorId: seat.vendorId, isMain: false };
  const keep = kind === 'CAP_CHANGED' ? await lockedVersion(tx, seat) : {};
  const result = await tx.vendorUser.updateMany({
    where,
    data: { ...data, ...keep },
  });
  if (result.count === 0) throw new NotFoundException(SEAT_NOT_FOUND);
  await tx.vendorSeatEvent.create({
    data: { seatId: seat.id, kind, ...actor },
  });
  const row = await tx.vendorUser.findFirstOrThrow({
    where,
    select: SEAT_SELECT,
  });
  const open = await openCounts(tx, seat.vendorId, [row.id]);
  return toSeatResponse(row, open.get(row.id) ?? 0);
}

/**
 * Locks the seat row and reads its `updatedAt` (the session version) so a cap change can write it back unchanged. The
 * lock stops a concurrent password reset or switch-off from being undone by the write. No row: 404.
 */
async function lockedVersion(
  tx: Prisma.TransactionClient,
  seat: { id: string; vendorId: string },
): Promise<{ updatedAt: Date }> {
  const rows = await tx.$queryRaw<{ updatedAt: Date }[]>`
    SELECT "updatedAt" FROM "vendor_users"
    WHERE "id" = ${seat.id} AND "vendorId" = ${seat.vendorId} AND "isMain" = false
    FOR UPDATE`;
  if (rows.length === 0) throw new NotFoundException(SEAT_NOT_FOUND);
  return { updatedAt: rows[0].updatedAt };
}
