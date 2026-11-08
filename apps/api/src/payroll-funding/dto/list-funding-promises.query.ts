import { MONTH_PATTERN } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID, Matches } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

export class ListFundingPromisesQuery extends PaginationQuery {
  @ApiProperty({ example: '2026-10', description: 'The work month, YYYY-MM.' })
  @Matches(MONTH_PATTERN, { message: 'Enter the month as YYYY-MM.' })
  month: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid client.' })
  clientId?: string;
}
