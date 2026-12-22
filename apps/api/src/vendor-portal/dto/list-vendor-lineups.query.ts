import { VENDOR_LINEUP_STAGES, type VendorLineupStage } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `q` matches the candidate's name; `stage` keeps the rows at that stage now (T-2508, D-22508c). */
export class ListVendorLineupsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: VENDOR_LINEUP_STAGES })
  @IsOptional()
  @IsIn(VENDOR_LINEUP_STAGES, { message: 'Choose a stage from the list.' })
  stage?: VendorLineupStage;
}
