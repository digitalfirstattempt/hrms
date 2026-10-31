import { BUILDER_DATASETS, type BuilderDataset } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { ReportColumn, ReportRow } from './report.response.js';

/**
 * `GET /report-builder/:dataset`: one page of the chosen columns. `total` is every row the filters
 * match; an Excel or PDF download of the same filters holds exactly that many rows.
 */
export class BuilderResponse {
  @ApiProperty({ enum: BUILDER_DATASETS })
  dataset: BuilderDataset;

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

  /** Rows the filters match, over all pages. */
  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
