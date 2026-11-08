import {
  COST_SHEET_EXPORT_FORMATS,
  type CostSheetExportFormat,
} from '@fa/shared';
import { ApiProperty, OmitType } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { ListPayrollProfitabilityQuery } from './list-payroll-profitability.query.js';

/** The report's filters without a page, and the file format: a download holds every match (T-1034, D-490). */
export class ExportPayrollProfitabilityQuery extends OmitType(
  ListPayrollProfitabilityQuery,
  ['page', 'pageSize', 'bySite'] as const,
) {
  @ApiProperty({ enum: COST_SHEET_EXPORT_FORMATS })
  @IsIn(COST_SHEET_EXPORT_FORMATS, { message: 'Choose CSV or Excel.' })
  format: CostSheetExportFormat;
}
