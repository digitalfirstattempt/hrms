import {
  VENDOR_ONBOARDING_STATES,
  type VendorOnboardingState,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** The tracker list: search by name or city, one state, a page. */
export class ListVendorOnboardingQuery extends PaginationQuery {
  @ApiPropertyOptional({
    enum: VENDOR_ONBOARDING_STATES,
    description:
      'Only this state. The counts in the response ignore it, so the filter chips keep their numbers.',
  })
  @IsOptional()
  @IsIn(VENDOR_ONBOARDING_STATES, {
    message: 'Choose a valid onboarding state.',
  })
  state?: VendorOnboardingState;
}

/** A vendor's timeline: newest first, one page at a time. */
export class VendorOnboardingTimelineQuery extends PaginationQuery {}
