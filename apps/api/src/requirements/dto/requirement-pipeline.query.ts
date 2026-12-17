import {
  POSITION_OUTCOMES,
  STAGES,
  type PositionOutcome,
  type Stage,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/**
 * `stage` gives one stage of the requirement's pipeline; without it every stage, in `STAGES` order. `outcome` keeps one
 * position-count bucket (`aligned`, `selected`, `rejected`, `joined`) by the counts' own rule and scope, so its total
 * equals the count shown on the requirement (T-2493, D-22493).
 */
export class RequirementPipelineQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: STAGES })
  @IsOptional()
  @IsIn(STAGES, { message: 'Choose a valid stage.' })
  stage?: Stage;

  /** One position-count bucket (T-2493, D-22493). */
  @ApiPropertyOptional({ enum: POSITION_OUTCOMES })
  @IsOptional()
  @IsIn(POSITION_OUTCOMES, { message: 'Choose a valid outcome.' })
  outcome?: PositionOutcome;
}
