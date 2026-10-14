import { VENDOR_STATUSES, type Page, type VendorStatus } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

/**
 * One vendor's track record (T-703, D-047). Every count is of the vendor's candidates, never of
 * anyone else's; the exact definitions are in `docs/decisions.md` (D-047).
 */
export class VendorPerformanceRow {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code; show it as `VEN-0001`. */
  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: VENDOR_STATUSES })
  status: VendorStatus;

  /** The staff member who manages this vendor. */
  @ApiProperty({ type: PersonSummary })
  owner: PersonSummary;

  /** Supplied: the vendor's candidates that are not archived. */
  @ApiProperty({ type: 'integer' })
  supplied: number;

  /** Submitted: supplied candidates that are on at least one live submission. */
  @ApiProperty({ type: 'integer' })
  submitted: number;

  /** Shortlisted: supplied candidates that reached Interview scheduled or later on a live submission. */
  @ApiProperty({ type: 'integer' })
  shortlisted: number;

  /** Placed: supplied candidates whose live submission is at Joined. */
  @ApiProperty({ type: 'integer' })
  placed: number;

  /** Placed divided by supplied, as a percentage with one decimal; null when nothing was supplied. */
  @ApiProperty({ type: 'number', nullable: true })
  successPercent: number | null;

  /**
   * Average days from a candidate being supplied to their first live submission, one decimal,
   * over the submitted candidates; null when there are none.
   */
  @ApiProperty({ type: 'number', nullable: true })
  averageDaysToSubmit: number | null;
}

export class VendorPerformancePage implements Page<VendorPerformanceRow> {
  @ApiProperty({ type: [VendorPerformanceRow] })
  items: VendorPerformanceRow[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
