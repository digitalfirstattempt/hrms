import {
  BUILDER_DATASETS,
  BUILDER_EXPORT_FORMATS,
  type BuilderExportFormat,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A repeated query key arrives as an array, a single one as a string: both become a list. */
function toList({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? [value] : value;
}

const MOST_COLUMNS = 30;

/**
 * Query of the custom report builder (T-797, F-073). `columns` are keys from the dataset's fixed list
 * (`BUILDER_COLUMNS`), in the order they should appear; the service checks each against the dataset
 * and the caller's role. `from` and `to` are India business days, both inclusive, on the dataset's
 * own date (`BUILDER_DATE_LABEL`), default this month so far. `filter` is the dataset's stage or standing.
 */
export class BuilderQuery extends PaginationQuery {
  @ApiProperty({
    type: 'array',
    items: { type: 'string' },
    minItems: 1,
    maxItems: MOST_COLUMNS,
    description: 'Column keys, in the order shown. Repeat the key.',
  })
  @Transform(toList)
  @IsArray({ message: 'Choose the columns to show.' })
  @ArrayMinSize(1, { message: 'Choose at least one column.' })
  @ArrayMaxSize(MOST_COLUMNS, {
    message: `Choose at most ${MOST_COLUMNS} columns.`,
  })
  @ArrayUnique({ message: 'Choose each column only once.' })
  @IsString({ each: true, message: 'Choose valid columns.' })
  @MaxLength(40, { each: true, message: 'Choose valid columns.' })
  columns: string[];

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

  @ApiPropertyOptional({
    description:
      'The dataset’s stage (submissions) or standing (invoices). Checked against its list in the service.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(40)
  filter?: string;
}

/** The same query for a download, which is not paged. */
export class ExportBuilderQuery extends OmitType(BuilderQuery, [
  'page',
  'pageSize',
] as const) {
  @ApiProperty({ enum: BUILDER_EXPORT_FORMATS })
  @IsIn(BUILDER_EXPORT_FORMATS, { message: 'Choose Excel or PDF.' })
  format: BuilderExportFormat;
}

export const BUILDER_DATASET_PARAM = {
  name: 'dataset',
  enum: BUILDER_DATASETS,
  description: 'Which dataset.',
} as const;
