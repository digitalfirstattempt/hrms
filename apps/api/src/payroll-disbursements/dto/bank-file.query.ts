import { ApiPropertyOptional } from '@nestjs/swagger';
import { BANK_FILE_LAYOUTS, type BankFileLayout } from '@fa/shared';
import { IsIn, IsOptional } from 'class-validator';
import { PayrollCostReportQuery } from '../../payroll/dto/payroll-cost-report.query.js';

/** `GET /payroll-disbursements/bank-file` (T-1221, D-1122): the month and the bank layout to write it in. */
export class BankFileQuery extends PayrollCostReportQuery {
  @ApiPropertyOptional({ enum: BANK_FILE_LAYOUTS, default: 'GENERIC' })
  @IsOptional()
  @IsIn(BANK_FILE_LAYOUTS, { message: 'Choose a listed bank layout.' })
  layout?: BankFileLayout;
}
