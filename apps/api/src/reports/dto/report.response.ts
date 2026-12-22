import {
  REPORT_COLUMN_FORMATS,
  REPORT_KINDS,
  type ReportColumnFormat,
  type ReportKind,
} from '@fa/shared';
import { ApiProperty, type ApiPropertyOptions } from '@nestjs/swagger';

/** One cell: text, a number, or `null` when there is nothing to show (a rate over zero rows). */
export type ReportCell = string | number | null;

const CELLS: ApiPropertyOptions = {
  type: 'array',
  items: { oneOf: [{ type: 'string' }, { type: 'number' }], nullable: true },
};

export class ReportColumn {
  @ApiProperty()
  key: string;

  @ApiProperty()
  label: string;

  @ApiProperty({ enum: REPORT_COLUMN_FORMATS })
  format: ReportColumnFormat;
}

export class ReportRow {
  /** Id of the person, client, job or vendor the row is about; `others` for the Others row (`REPORT_OTHERS_ID`). */
  @ApiProperty()
  id: string;

  /** One value per column, in column order. */
  @ApiProperty(CELLS)
  cells: ReportCell[];
}

/**
 * `GET /reports/:kind`: one page of rows, plus the totals over every row the filters match (not
 * only this page). The CSV export is built from the same rows, columns and totals.
 */
export class ReportResponse {
  @ApiProperty({ enum: REPORT_KINDS })
  kind: ReportKind;

  @ApiProperty()
  title: string;

  /** First and last India day the report covers, inclusive. */
  @ApiProperty({ type: String, format: 'date' })
  from: string;

  @ApiProperty({ type: String, format: 'date' })
  to: string;

  @ApiProperty({ type: String, format: 'date-time' })
  generatedAt: string;

  @ApiProperty({ type: [ReportColumn] })
  columns: ReportColumn[];

  @ApiProperty({ type: [ReportRow] })
  items: ReportRow[];

  /** Named rows the filters match, over all pages. The Others row, added after the last one, is not counted. */
  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** The totals row: the first cell is the word "Total", the rest follow the columns. */
  @ApiProperty(CELLS)
  totals: ReportCell[];
}
