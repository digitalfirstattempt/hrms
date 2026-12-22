import {
  EXPENSE_CATEGORIES,
  EXPENSE_STATUSES,
  type ExpenseCategory,
  type ExpenseStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsISO8601, IsOptional, Matches } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * `q` matches title or notes. `from` and `to` bound `spentOn`, both inclusive (a month is
 * `from=2026-10-01&to=2026-10-31`). Archived expenses are left out. Newest spend first.
 */
export class ListExpensesQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: EXPENSE_STATUSES })
  @IsOptional()
  @IsIn(EXPENSE_STATUSES, { message: 'Choose a valid status.' })
  status?: ExpenseStatus;

  @ApiPropertyOptional({ enum: EXPENSE_CATEGORIES })
  @IsOptional()
  @IsIn(EXPENSE_CATEGORIES, { message: 'Choose a valid category.' })
  category?: ExpenseCategory;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @Matches(DATE, { message: 'Enter the from date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real from date.' })
  from?: string;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @Matches(DATE, { message: 'Enter the to date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real to date.' })
  to?: string;

  /** The India month an expense was approved in and still is Approved (T-2507): the dashboard's Approved this month. */
  @ApiPropertyOptional({ example: '2026-10' })
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, {
    message: 'Enter the approval month as YYYY-MM.',
  })
  approvedMonth?: string;
}
