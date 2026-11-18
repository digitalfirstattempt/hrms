import { VENDOR_STATUSES, type Page, type VendorStatus } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

/**
 * The numbers of the performance page (T-703, D-049), for one vendor or, as the totals row, for every
 * vendor the filters match (T-707). Every count is of the vendor's candidates, never of anyone
 * else's; the exact definitions are in `docs/decisions.md` (D-049).
 */
export class VendorPerformanceTotals {
  /** Supplied: the vendor's candidates that are not archived (inside the supply window, if any). */
  @ApiProperty({ type: 'integer' })
  supplied: number;

  /** Submitted: supplied candidates that are on at least one live submission. */
  @ApiProperty({ type: 'integer' })
  submitted: number;

  /** Shortlisted: supplied candidates that reached Interview scheduled or later on a live submission. */
  @ApiProperty({ type: 'integer' })
  shortlisted: number;

  /**
   * Selected: supplied candidates that reached Selected or Joined on a live submission, even if they dropped out
   * afterwards (T-2047, D-2112).
   */
  @ApiProperty({ type: 'integer' })
  selected: number;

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

  /**
   * Jobs shared with the vendor that the caller can see and that are not archived: the vendor sheet's Assigned
   * requirements (T-1694, D-2110). In the totals row, the sum over every vendor the filters match (T-2081, D-2271).
   */
  @ApiProperty({ type: 'integer' })
  jobsShared: number;

  /** Of `jobsShared`, the jobs the vendor's current answer is Accepted on (T-1694, D-2110); summed in the totals row. */
  @ApiProperty({ type: 'integer' })
  jobsAccepted: number;
}

/** One vendor's track record: who the vendor is, and its numbers. */
export class VendorPerformanceRow extends VendorPerformanceTotals {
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

  /** The recruiter the vendor is mapped to (`vendors.recruiterId`, T-1902), or null when unmapped (T-2047). */
  @ApiProperty({ type: PersonSummary, nullable: true })
  recruiter: PersonSummary | null;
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

  /**
   * The totals row over every vendor the filters match, not only this page (T-707): each count is
   * the sum of the vendors' counts; the success rate and the average are over all those candidates.
   */
  @ApiProperty({ type: VendorPerformanceTotals })
  totals: VendorPerformanceTotals;
}
