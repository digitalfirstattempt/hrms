import { FEE_REVISION_STATUSES, type FeeRevisionStatus } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsISO8601, IsOptional, Matches } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** Newest effective date first (T-895, D-336). */
export class ListFeeRevisionsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: FEE_REVISION_STATUSES })
  @IsOptional()
  @IsIn(FEE_REVISION_STATUSES, { message: 'Choose a valid status.' })
  status?: FeeRevisionStatus;
}

export class FeeInForceQuery {
  @ApiProperty({ type: String, format: 'date', example: '2026-10-01' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Enter the day as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real day.' })
  on: string;
}
