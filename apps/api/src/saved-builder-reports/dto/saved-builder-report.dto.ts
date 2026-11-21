import {
  BUILDER_DATASETS,
  SAVED_BUILDER_NAME_MAX,
  SAVED_PERIODS,
  type BuilderDataset,
  type Page,
  type SavedPeriod,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';
import { squashOrNull, trimOrNull } from '../../common/text.js';

const MOST_COLUMNS = 30;

/** A new saved builder report (T-2300, D-22300). The owner is the caller; columns and filter are checked in the service. */
export class CreateSavedBuilderReportDto {
  @ApiProperty({ enum: BUILDER_DATASETS })
  @IsIn(BUILDER_DATASETS, { message: 'Choose a dataset.' })
  dataset: BuilderDataset;

  @ApiProperty({ maxLength: SAVED_BUILDER_NAME_MAX })
  @Transform(({ value }) => squashOrNull({ value }) ?? '')
  @IsString({ message: 'Name the report.' })
  @IsNotEmpty({ message: 'Name the report.' })
  @MaxLength(SAVED_BUILDER_NAME_MAX, {
    message: `Use at most ${SAVED_BUILDER_NAME_MAX} characters for the name.`,
  })
  name: string;

  @ApiProperty({ type: [String], minItems: 1, maxItems: MOST_COLUMNS })
  @IsArray({ message: 'Choose the columns to show.' })
  @ArrayMinSize(1, { message: 'Choose at least one column.' })
  @ArrayMaxSize(MOST_COLUMNS, {
    message: `Choose at most ${MOST_COLUMNS} columns.`,
  })
  @ArrayUnique({ message: 'Choose each column only once.' })
  @IsString({ each: true, message: 'Choose valid columns.' })
  @MaxLength(40, { each: true, message: 'Choose valid columns.' })
  columns: string[];

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(40)
  filter?: string | null;

  /** A relative period, resolved to dates on every run. Empty means this month so far. */
  @ApiPropertyOptional({ enum: SAVED_PERIODS, nullable: true })
  @IsOptional()
  @IsIn(SAVED_PERIODS, { message: 'Choose a valid period.' })
  period?: SavedPeriod | null;
}

export class ListSavedBuilderReportsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: BUILDER_DATASETS })
  @IsOptional()
  @IsIn(BUILDER_DATASETS, { message: 'Choose a dataset.' })
  dataset?: BuilderDataset;
}

export class SavedBuilderReportResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: BUILDER_DATASETS })
  dataset: BuilderDataset;

  @ApiProperty()
  name: string;

  @ApiProperty({ type: [String] })
  columns: string[];

  @ApiProperty({ type: String, nullable: true })
  q: string | null;

  @ApiProperty({ type: String, nullable: true })
  filter: string | null;

  @ApiProperty({ enum: SAVED_PERIODS, nullable: true })
  period: SavedPeriod | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class SavedBuilderReportPage implements Page<SavedBuilderReportResponse> {
  @ApiProperty({ type: [SavedBuilderReportResponse] })
  items: SavedBuilderReportResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** Re-run of a saved report: one page of its rows (the search `q` of a page query is ignored; the saved one applies). */
export class RunSavedBuilderReportQuery extends PaginationQuery {}
