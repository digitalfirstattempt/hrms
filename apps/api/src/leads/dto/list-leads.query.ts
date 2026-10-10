import {
  LEAD_SOURCES,
  LEAD_STATUSES,
  type LeadSource,
  type LeadStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/**
 * `q` matches the name, email, skills or location (ignoring case) or the phone number (by its
 * digits, at least 3). Archived leads are left out. Newest first.
 */
export class ListLeadsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: LEAD_SOURCES })
  @IsOptional()
  @IsIn(LEAD_SOURCES, { message: 'Choose a valid source.' })
  source?: LeadSource;

  /** `OPEN` = not a candidate yet; `CONVERTED` = became a candidate. Empty = both. */
  @ApiPropertyOptional({ enum: LEAD_STATUSES })
  @IsOptional()
  @IsIn(LEAD_STATUSES, { message: 'Choose a valid lead status.' })
  status?: LeadStatus;
}
