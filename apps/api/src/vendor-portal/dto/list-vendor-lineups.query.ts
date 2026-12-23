import {
  LINEUP_LABEL_FILTERS,
  POST_INTERVIEW_STATUSES,
  VENDOR_LINEUP_STAGES,
  type LineupLabelFilter,
  type PostInterviewStatus,
  type VendorLineupStage,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/**
 * `q` matches the candidate's name; `stage` keeps the rows at that stage now (T-2508, D-22508c), `postInterviewStatus`
 * the rows whose outcome reads so and `label` those labelled Not interested or Replacement, as on staff Lineups (T-2515).
 */
export class ListVendorLineupsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: VENDOR_LINEUP_STAGES })
  @IsOptional()
  @IsIn(VENDOR_LINEUP_STAGES, { message: 'Choose a stage from the list.' })
  stage?: VendorLineupStage;

  @ApiPropertyOptional({ enum: POST_INTERVIEW_STATUSES })
  @IsOptional()
  @IsIn(POST_INTERVIEW_STATUSES, {
    message: 'Choose an outcome from the list.',
  })
  postInterviewStatus?: PostInterviewStatus;

  @ApiPropertyOptional({ enum: LINEUP_LABEL_FILTERS })
  @IsOptional()
  @IsIn(LINEUP_LABEL_FILTERS, { message: 'Choose a label from the list.' })
  label?: LineupLabelFilter;
}
