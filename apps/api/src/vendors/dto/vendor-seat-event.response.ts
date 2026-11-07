import type { Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** Seat actions the vendor's own main login or staff can take (the Prisma enum `VendorSeatEventKind`). */
export const VENDOR_SEAT_EVENT_KINDS = [
  'CREATED',
  'PASSWORD_RESET',
  'DISABLED',
  'ENABLED',
  'CAP_CHANGED',
] as const;

/** One row of a vendor's seat audit trail (T-1140, D-431): who did what to which seat. */
export class VendorSeatEventResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  seatId: string;

  @ApiProperty()
  seatName: string;

  @ApiProperty({ enum: VENDOR_SEAT_EVENT_KINDS })
  kind: (typeof VENDOR_SEAT_EVENT_KINDS)[number];

  /** `VENDOR` = the vendor's main login, `STAFF` = a First Attempt user. */
  @ApiProperty({ enum: ['VENDOR', 'STAFF'] })
  actorKind: 'VENDOR' | 'STAFF';

  /** The staff member's name, or the vendor login's email. */
  @ApiProperty()
  actorName: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class VendorSeatEventPage implements Page<VendorSeatEventResponse> {
  @ApiProperty({ type: [VendorSeatEventResponse] })
  items: VendorSeatEventResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
