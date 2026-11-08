import { MONTH_PATTERN } from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsUUID, Matches } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `q` matches the client's name. */
export class ListPayrollProfitabilityQuery extends PaginationQuery {
  @ApiProperty({ example: '2026-10', description: 'YYYY-MM.' })
  @Matches(MONTH_PATTERN, { message: 'Enter the month as YYYY-MM.' })
  month: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid client.' })
  clientId?: string;

  @ApiPropertyOptional({
    description:
      "true lists one row per client and site (T-1035): revenue follows the invoice's site, or its lines' sites on an invoice for every site.",
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'bySite must be true or false.' })
  bySite?: boolean;
}
