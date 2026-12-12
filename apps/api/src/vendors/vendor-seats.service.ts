import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { hashPassword } from '../auth/password.js';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { pageArgs } from '../common/pagination.query.js';
import { vendorScope } from '../common/data-scope.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ListVendorSeatsQuery } from '../vendor-portal/dto/list-vendor-seats.query.js';
import type { ResetVendorSeatPasswordDto } from '../vendor-portal/dto/vendor-seat.dto.js';
import type {
  VendorSeatPage,
  VendorSeatResponse,
} from '../vendor-portal/dto/vendor-seat.response.js';
import {
  changeSeat,
  listSeats,
} from '../vendor-portal/vendor-portal-seats.service.js';
import type { ListVendorSeatEventsQuery } from './dto/list-vendor-seat-events.query.js';
import type {
  VendorSeatEventPage,
  VendorSeatEventResponse,
} from './dto/vendor-seat-event.response.js';

const VENDOR_NOT_FOUND = 'This vendor was not found.';

const EVENT_SELECT = {
  id: true,
  seatId: true,
  kind: true,
  createdAt: true,
  seat: { select: { name: true, email: true } },
  actor: { select: { email: true } },
  staffActor: { select: { name: true } },
} satisfies Prisma.VendorSeatEventSelect;

type EventRow = Prisma.VendorSeatEventGetPayload<{
  select: typeof EVENT_SELECT;
}>;

function toEvent(row: EventRow): VendorSeatEventResponse {
  return {
    id: row.id,
    seatId: row.seatId,
    seatName: row.seat.name ?? row.seat.email,
    kind: row.kind,
    actorKind: row.staffActor ? 'STAFF' : 'VENDOR',
    actorName: row.staffActor?.name ?? row.actor?.email ?? '',
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Staff view of a vendor's recruiter seats (T-1140, F-153, D-430 to D-432). The vendor is found with `vendorScope`
 * (a Manager's own vendors; out of scope is a 404) and every seat query is limited to that vendor's non-main logins.
 * Switching off and on and password reset reuse the portal's `changeSeat`, so the audit row and the session end are
 * the same code; the row's actor is the staff user. Staff do not create seats (the vendor's main login does, D-371).
 */
@Injectable()
export class VendorSeatsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    user: SessionUser,
    vendorId: string,
    query: ListVendorSeatsQuery,
  ): Promise<VendorSeatPage> {
    await this.visible(this.prisma, user, vendorId);
    return listSeats(this.prisma, vendorId, query);
  }

  async events(
    user: SessionUser,
    vendorId: string,
    query: ListVendorSeatEventsQuery,
  ): Promise<VendorSeatEventPage> {
    await this.visible(this.prisma, user, vendorId);
    const where: Prisma.VendorSeatEventWhereInput = {
      seat: { vendorId, isMain: false },
      ...(query.seatId && { seatId: query.seatId }),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.vendorSeatEvent.findMany({
        where,
        select: EVENT_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.vendorSeatEvent.count({ where }),
    ]);
    return {
      items: rows.map(toEvent),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async resetPassword(
    user: SessionUser,
    vendorId: string,
    seatId: string,
    dto: ResetVendorSeatPasswordDto,
  ): Promise<VendorSeatResponse> {
    // Scope first, so an out-of-scope id costs no hashing; `change` checks again inside the write.
    await this.visible(this.prisma, user, vendorId, true);
    const passwordHash = await hashPassword(dto.password);
    return this.change(user, vendorId, seatId, 'PASSWORD_RESET', {
      passwordHash,
    });
  }

  disable(
    user: SessionUser,
    vendorId: string,
    seatId: string,
  ): Promise<VendorSeatResponse> {
    return this.change(user, vendorId, seatId, 'DISABLED', {
      disabledAt: new Date(),
    });
  }

  enable(
    user: SessionUser,
    vendorId: string,
    seatId: string,
  ): Promise<VendorSeatResponse> {
    return this.change(user, vendorId, seatId, 'ENABLED', { disabledAt: null });
  }

  /** Scope is checked again inside the write's transaction; an archived vendor takes no change (404). */
  private change(
    user: SessionUser,
    vendorId: string,
    seatId: string,
    kind: 'PASSWORD_RESET' | 'DISABLED' | 'ENABLED',
    data: Prisma.VendorUserUpdateManyMutationInput,
  ): Promise<VendorSeatResponse> {
    return this.prisma.$transaction(async (tx) => {
      await this.visible(tx, user, vendorId, true);
      return changeSeat(
        tx,
        { id: seatId, vendorId },
        { staffActorId: user.id },
        kind,
        data,
      );
    });
  }

  private async visible(
    db: Prisma.TransactionClient | PrismaService,
    user: SessionUser,
    vendorId: string,
    forWrite = false,
  ): Promise<void> {
    const vendor = await db.vendor.findFirst({
      where: {
        AND: [
          { id: vendorId },
          vendorScope(user),
          ...(forWrite ? [{ archivedAt: null }] : []),
        ],
      },
      select: { id: true },
    });
    if (!vendor) throw new NotFoundException(VENDOR_NOT_FOUND);
  }
}
