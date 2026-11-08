import {
  MINIMUM_REQUEST_STATUSES,
  type MinimumRequestStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

export class ListMinimumRequestsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: MINIMUM_REQUEST_STATUSES })
  @IsOptional()
  @IsIn(MINIMUM_REQUEST_STATUSES, { message: 'Choose a request status.' })
  status?: MinimumRequestStatus;
}
