import {
  DATA_LOG_STATUSES,
  LEAD_SOURCES,
  type DataLogStatus,
  type LeadSource,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/**
 * `q` matches the name or remark (ignoring case) or the phone number (by its digits, at least 3).
 * Archived rows are left out. Newest first.
 */
export class ListDataLogQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: LEAD_SOURCES })
  @IsOptional()
  @IsIn(LEAD_SOURCES, { message: 'Choose a valid source.' })
  source?: LeadSource;

  @ApiPropertyOptional({ enum: DATA_LOG_STATUSES })
  @IsOptional()
  @IsIn(DATA_LOG_STATUSES, { message: 'Choose a valid status.' })
  status?: DataLogStatus;
}
