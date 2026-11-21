import {
  VENDOR_COMMISSION_ELIGIBILITIES,
  VENDOR_PAYOUT_APPROVAL_STATES,
  VENDOR_PAYOUT_BUCKETS,
  VENDOR_PAYOUT_STATUSES,
  type VendorPayoutApprovalState,
  type VendorPayoutBucket,
  type VendorCommissionEligibility,
  type VendorPayoutStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/**
 * Filters of `GET /vendor-payouts` (T-702, D-100). The inherited `q` matches the candidate's or the agency's name.
 * Newest due date first.
 */
export class ListVendorPayoutsQuery extends PaginationQuery {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid vendor.' })
  vendorId?: string;

  /** One placement's payouts, e.g. the dropped placement of an overdue replacement case (T-1700, FLOW-044). */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid joining.' })
  joiningId?: string;

  /** One candidate's payouts across their placements: the candidate sheet's Payout & incentive tab (T-1655, NEW-022). */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid candidate.' })
  candidateId?: string;

  @ApiPropertyOptional({ enum: VENDOR_PAYOUT_STATUSES })
  @IsOptional()
  @IsIn(VENDOR_PAYOUT_STATUSES, { message: 'Choose a valid status.' })
  status?: VendorPayoutStatus;

  /** Commission eligibility today (T-849, F-116, D-297); combines with `status` by AND. */
  @ApiPropertyOptional({ enum: VENDOR_COMMISSION_ELIGIBILITIES })
  @IsOptional()
  @IsIn(VENDOR_COMMISSION_ELIGIBILITIES, {
    message: 'Choose a valid eligibility.',
  })
  eligibility?: VendorCommissionEligibility;

  /** Approval state today (T-850, F-117, D-325); combines with the other filters by AND. */
  @ApiPropertyOptional({ enum: VENDOR_PAYOUT_APPROVAL_STATES })
  @IsOptional()
  @IsIn(VENDOR_PAYOUT_APPROVAL_STATES, {
    message: 'Choose a valid approval state.',
  })
  approval?: VendorPayoutApprovalState;

  /** Only payouts whose candidate dropped inside the replacement period with no liability recorded (T-1081, D-926). */
  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  liabilityToRecord?: boolean;

  /** The dashboard card's bucket (T-2311, FLOW-050): pending approval, due, overdue or released; ANDs with the rest. */
  @ApiPropertyOptional({ enum: VENDOR_PAYOUT_BUCKETS })
  @IsOptional()
  @IsIn(VENDOR_PAYOUT_BUCKETS, { message: 'Choose a valid payout bucket.' })
  bucket?: VendorPayoutBucket;
}
