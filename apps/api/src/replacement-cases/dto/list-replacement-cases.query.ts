import {
  REPLACEMENT_CASE_STATUSES,
  type ReplacementCaseStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

export class ListReplacementCasesQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: REPLACEMENT_CASE_STATUSES })
  @IsOptional()
  @IsIn(REPLACEMENT_CASE_STATUSES, {
    message: 'Status must be OPEN, FULFILLED or CANCELLED.',
  })
  status?: ReplacementCaseStatus;

  /** The cases of one candidate's dropped placements: the candidate sheet's Joining tab (T-1655, NEW-021, NEW-022). */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid candidate.' })
  candidateId?: string;
}
