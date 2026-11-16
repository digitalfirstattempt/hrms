import {
  REPORT_KINDS,
  SAVED_FILTER_NAME_MAX,
  type Page,
  type ReportKind,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';
import { squashOrNull, trimOrNull } from '../../common/text.js';

/** A new saved filter set (T-1909, D-1909). The owner is the caller. Which filters the report takes is checked in the service. */
export class CreateSavedReportFilterDto {
  @ApiProperty({ enum: REPORT_KINDS })
  @IsIn(REPORT_KINDS, { message: 'Choose a report.' })
  kind: ReportKind;

  @ApiProperty({ maxLength: SAVED_FILTER_NAME_MAX })
  // Blank or missing becomes '' (not null) so only "Name the saved filter." fails, never the length rule.
  @Transform(({ value }) => squashOrNull({ value }) ?? '')
  @IsString({ message: 'Name the saved filter.' })
  @IsNotEmpty({ message: 'Name the saved filter.' })
  @MaxLength(SAVED_FILTER_NAME_MAX, {
    message: `Use at most ${SAVED_FILTER_NAME_MAX} characters for the name.`,
  })
  name: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(40)
  status?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  costCentre?: string | null;
}

export class ListSavedReportFiltersQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: REPORT_KINDS })
  @IsOptional()
  @IsIn(REPORT_KINDS, { message: 'Choose a report.' })
  kind?: ReportKind;
}

export class SavedReportFilterResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: REPORT_KINDS })
  kind: ReportKind;

  @ApiProperty()
  name: string;

  @ApiProperty({ type: String, nullable: true })
  q: string | null;

  @ApiProperty({ type: String, nullable: true })
  status: string | null;

  @ApiProperty({ type: String, nullable: true })
  costCentre: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class SavedReportFilterPage implements Page<SavedReportFilterResponse> {
  @ApiProperty({ type: [SavedReportFilterResponse] })
  items: SavedReportFilterResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
