import {
  LEAD_SOURCES,
  LEAD_STATUSES,
  type LeadSource,
  type LeadStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsISO8601, IsOptional, Matches } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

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

  /** Leads added on or after this India day, `YYYY-MM-DD` (T-2508): the days a Sourcing channels row counts. */
  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @Matches(DATE, { message: 'Enter the from date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real from date.' })
  createdFrom?: string;

  /** Leads added on or before this India day, `YYYY-MM-DD`; with `createdFrom`, both inclusive (T-2508). */
  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @Matches(DATE, { message: 'Enter the to date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real to date.' })
  createdTo?: string;
}
