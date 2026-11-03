import { VENDOR_STATUSES, type Page, type VendorStatus } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

/** One suspend or reinstate of a vendor: who, when, from, to and why (T-854, D-168). */
export class VendorStatusChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: VENDOR_STATUSES })
  fromStatus: VendorStatus;

  @ApiProperty({ enum: VENDOR_STATUSES })
  toStatus: VendorStatus;

  @ApiProperty()
  reason: string;

  @ApiProperty({ type: PersonSummary })
  changedBy: PersonSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class VendorStatusChangePage implements Page<VendorStatusChangeResponse> {
  @ApiProperty({ type: [VendorStatusChangeResponse] })
  items: VendorStatusChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
