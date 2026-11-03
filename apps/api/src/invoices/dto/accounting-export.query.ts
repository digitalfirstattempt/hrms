import {
  ACCOUNTING_EXPORT_KINDS,
  ACCOUNTING_EXPORT_TARGETS,
  type AccountingExportKind,
  type AccountingExportTarget,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsISO8601, Matches } from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Filters of the accounting export (T-863, D-165). `from` and `to` are India business days, both
 * inclusive: the invoice date for SALES, the date received for RECEIPTS. All four are required.
 */
export class AccountingExportQuery {
  @ApiProperty({ enum: ACCOUNTING_EXPORT_KINDS })
  @IsIn(ACCOUNTING_EXPORT_KINDS, { message: 'Choose what to export.' })
  kind: AccountingExportKind;

  @ApiProperty({ enum: ACCOUNTING_EXPORT_TARGETS })
  @IsIn(ACCOUNTING_EXPORT_TARGETS, {
    message: 'Choose the accounting package.',
  })
  target: AccountingExportTarget;

  @ApiProperty({ type: String, format: 'date' })
  @Matches(DATE, { message: 'Enter the from date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real from date.' })
  from: string;

  @ApiProperty({ type: String, format: 'date' })
  @Matches(DATE, { message: 'Enter the to date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real to date.' })
  to: string;
}
