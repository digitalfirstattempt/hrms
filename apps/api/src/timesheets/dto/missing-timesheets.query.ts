import { MONTH_PATTERN } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID, Matches } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';
import { MONTH_MESSAGE } from './create-timesheet.dto.js';

/** `q` matches the employee's name or the deployment's site. The month is required: the worklist answers "who has no approved timesheet for this month" (T-982). */
export class MissingTimesheetsQuery extends PaginationQuery {
  @ApiProperty({
    example: '2026-10',
    description: 'YYYY-MM, not a future month.',
  })
  @Matches(MONTH_PATTERN, { message: MONTH_MESSAGE })
  month: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid client.' })
  clientId?: string;
}
