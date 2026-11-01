import { STAGE_REQUEST_STATUSES, type StageRequestStatus } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/**
 * `GET /stage-change-requests`: requests in the caller's scope (`stageRequestScope`), newest first.
 * `toDecide=true` keeps only pending requests the caller may approve. `q` matches the candidate,
 * the requirement or the client.
 */
export class ListStageRequestsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: STAGE_REQUEST_STATUSES })
  @IsOptional()
  @IsIn(STAGE_REQUEST_STATUSES, { message: 'Choose a valid status.' })
  status?: StageRequestStatus;

  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'toDecide must be true or false.' })
  toDecide?: boolean;
}
