import {
  REJECTION_VENDOR_STATUSES,
  type Page,
  type RejectionVendorStatus,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** A rejection reason of the catalog (T-882, F-149). */
export class RejectionReasonResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  label: string;

  /** What a vendor is told when a candidate is dropped for this reason. */
  @ApiProperty()
  vendorFeedback: string;

  /** The status the vendor portal shows for a candidate dropped for this reason (T-1903, D-1736). */
  @ApiProperty({ enum: REJECTION_VENDOR_STATUSES })
  vendorStatus: RejectionVendorStatus;
}

export class RejectionReasonPage implements Page<RejectionReasonResponse> {
  @ApiProperty({ type: [RejectionReasonResponse] })
  items: RejectionReasonResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** How many dropped submissions one reason accounts for. */
export class RejectionReasonCount {
  /** Null = dropped with no reason given. */
  @ApiProperty({ format: 'uuid', nullable: true, type: String })
  reasonId: string | null;

  /** The reason's name, or null for the "no reason given" row. */
  @ApiProperty({ nullable: true, type: String })
  label: string | null;

  @ApiProperty({ type: 'integer' })
  count: number;
}

/** Dropped submissions in the caller's scope, by reason, most common first. */
export class RejectionReasonAnalytics {
  @ApiProperty({ type: [RejectionReasonCount] })
  items: RejectionReasonCount[];

  @ApiProperty({ type: 'integer' })
  total: number;
}
