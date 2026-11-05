import {
  MONTH_PATTERN,
  TIMESHEET_STATUSES,
  type TimesheetStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID, Matches } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';
import { MONTH_MESSAGE } from './create-timesheet.dto.js';

/** `q` matches the employee's name or the deployment's site. */
export class ListTimesheetsQuery extends PaginationQuery {
  @ApiPropertyOptional({ example: '2026-11', description: 'YYYY-MM.' })
  @IsOptional()
  @Matches(MONTH_PATTERN, { message: MONTH_MESSAGE })
  month?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid client.' })
  clientId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid deployment.' })
  deploymentId?: string;

  @ApiPropertyOptional({ enum: TIMESHEET_STATUSES })
  @IsOptional()
  @IsIn(TIMESHEET_STATUSES, { message: 'Choose a valid status.' })
  status?: TimesheetStatus;
}
