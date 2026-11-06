import {
  COST_SHEET_EXPORT_FORMATS,
  type CostSheetExportFormat,
} from '@fa/shared';
import { ApiProperty, OmitType } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { ListCostSheetQuery } from './list-cost-sheet.query.js';

/** The sheet's filters without a page, and the file format: a download holds every match (T-983, D-450). */
export class ExportCostSheetQuery extends OmitType(ListCostSheetQuery, [
  'page',
  'pageSize',
] as const) {
  @ApiProperty({ enum: COST_SHEET_EXPORT_FORMATS })
  @IsIn(COST_SHEET_EXPORT_FORMATS, { message: 'Choose CSV or Excel.' })
  format: CostSheetExportFormat;
}
