import {
  INCENTIVE_STATUSES,
  MONTH_PATTERN,
  type IncentiveStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID, Matches } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/**
 * Filters of `GET /incentives` (T-783, D-119). The inherited `q` matches the person's, the rule's or
 * the candidate's name. Newest due day first.
 */
export class ListIncentivesQuery extends PaginationQuery {
  /** The month earned, `YYYY-MM`. */
  @ApiPropertyOptional({ example: '2026-11' })
  @IsOptional()
  @Matches(MONTH_PATTERN, { message: 'Enter the month as YYYY-MM.' })
  month?: string;

  @ApiPropertyOptional({ enum: INCENTIVE_STATUSES })
  @IsOptional()
  @IsIn(INCENTIVE_STATUSES, { message: 'Choose a valid status.' })
  status?: IncentiveStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid person.' })
  recipientId?: string;

  /** One candidate's incentives, through the joinings that earned them (T-1655, NEW-022), and the monthly slab rows that counted one of them, at the whole month's amount (T-2138). */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid candidate.' })
  candidateId?: string;
}
