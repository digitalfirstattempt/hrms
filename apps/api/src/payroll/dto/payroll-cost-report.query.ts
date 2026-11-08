import {
  MONTH_PATTERN,
  STATUTORY_LAYOUTS,
  type StatutoryLayout,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, Matches } from 'class-validator';

/** `GET /payslips/cost-report` (T-754, D-086): the month to total, `YYYY-MM`. */
export class PayrollCostReportQuery {
  @ApiProperty({ example: '2026-10', pattern: MONTH_PATTERN.source })
  @Matches(MONTH_PATTERN, { message: 'Choose the month as YYYY-MM.' })
  month: string;
}

/** `GET /payslips/cost-report/statutory-export`: the month and, optionally, a portal upload layout (T-1340, D-1123). */
export class StatutoryExportQuery extends PayrollCostReportQuery {
  @ApiPropertyOptional({ enum: STATUTORY_LAYOUTS, default: 'SUMMARY' })
  @IsOptional()
  @IsIn(STATUTORY_LAYOUTS, { message: 'Choose a valid layout.' })
  layout?: StatutoryLayout;
}
