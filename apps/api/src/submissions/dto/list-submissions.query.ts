import {
  STAGES,
  SUBMISSION_STATUSES,
  type Stage,
  type SubmissionStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/**
 * `q` matches the candidate's name, the requirement's title or the client's name (any case).
 * `stage` gives one board column; `status` keeps one status within a stage (T-1904). `candidateId` gives one candidate's submissions (T-038).
 * Most recently changed first.
 */
export class ListSubmissionsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: STAGES })
  @IsOptional()
  @IsIn(STAGES, { message: 'Choose a valid stage.' })
  stage?: Stage;

  @ApiPropertyOptional({ enum: SUBMISSION_STATUSES })
  @IsOptional()
  @IsIn(SUBMISSION_STATUSES, { message: 'Choose a valid status.' })
  status?: SubmissionStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid candidate.' })
  candidateId?: string;
}
