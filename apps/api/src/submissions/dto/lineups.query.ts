import {
  LINEUP_LABEL_FILTERS,
  POST_INTERVIEW_STATUSES,
  STAGES,
  type LineupLabelFilter,
  type PostInterviewStatus,
  type Stage,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

/**
 * `GET /submissions/lineups` (T-2471, D-22475 line 11): the rows after the interview (a post-interview outcome, or
 * Selected, Joined or Dropped) in the caller's scope. `q` matches the candidate's name, the job title or the client's
 * name. Most recently changed first. `billed` (T-2480) keeps billed (`true`) or not billed (`false`) rows; it applies
 * for the Owner and Managers only and is ignored for every other role. `label` (T-2505) keeps the rows labelled Not
 * interested or Replacement, for every role.
 */
export class LineupsQuery extends PaginationQuery {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid client.' })
  clientId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid requirement.' })
  requirementId?: string;

  @ApiPropertyOptional({ enum: POST_INTERVIEW_STATUSES })
  @IsOptional()
  @IsIn(POST_INTERVIEW_STATUSES, {
    message: 'Choose a valid post-interview status.',
  })
  postInterviewStatus?: PostInterviewStatus;

  @ApiPropertyOptional({ enum: STAGES })
  @IsOptional()
  @IsIn(STAGES, { message: 'Choose a valid stage.' })
  stage?: Stage;

  @ApiPropertyOptional({ enum: LINEUP_LABEL_FILTERS })
  @IsOptional()
  @IsIn(LINEUP_LABEL_FILTERS, { message: 'Choose a valid label.' })
  label?: LineupLabelFilter;

  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean({ message: 'billed must be true or false.' })
  billed?: boolean;
}
