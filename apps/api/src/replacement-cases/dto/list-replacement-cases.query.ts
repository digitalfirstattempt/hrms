import {
  REPLACEMENT_CASE_STATUSES,
  type ReplacementCaseStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

export class ListReplacementCasesQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: REPLACEMENT_CASE_STATUSES })
  @IsOptional()
  @IsIn(REPLACEMENT_CASE_STATUSES, {
    message: 'Status must be OPEN, FULFILLED or CANCELLED.',
  })
  status?: ReplacementCaseStatus;
}
