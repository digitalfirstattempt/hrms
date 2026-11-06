import {
  DISBURSEMENT_STATES,
  MONTH_PATTERN,
  type DisbursementState,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, Matches } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `q` matches the employee's name or email. Newest code first within the month. */
export class ListReconciliationQuery extends PaginationQuery {
  @ApiProperty({ example: '2026-10', description: 'YYYY-MM.' })
  @Matches(MONTH_PATTERN, { message: 'Choose the month as YYYY-MM.' })
  month: string;

  @ApiPropertyOptional({ enum: DISBURSEMENT_STATES })
  @IsOptional()
  @IsIn(DISBURSEMENT_STATES, { message: 'Choose a valid payment state.' })
  state?: DisbursementState;

  @ApiPropertyOptional({
    description:
      'Only payslips whose payment failed, was reversed or is part paid.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'exceptionsOnly must be true or false.' })
  exceptionsOnly?: boolean;
}
