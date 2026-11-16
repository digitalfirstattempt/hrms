import {
  RECRUITER_COMPARE_MAX,
  REPORT_KINDS,
  SAVED_FILTER_NAME_MAX,
  SAVED_FILTER_TABS,
  SAVED_PERIODS,
  type Page,
  type ReportKind,
  type SavedFilterTab,
  type SavedPeriod,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';
import { squashOrNull, trimOrNull } from '../../common/text.js';

/**
 * A new saved filter set (T-1909, D-1909, T-1923, D-2031). The owner is the caller. Exactly one of `kind` (a standard
 * report) or `tab` (dropouts, workload, compare) names where it opens; which filters that takes is checked in the service.
 */
export class CreateSavedReportFilterDto {
  @ApiPropertyOptional({ enum: REPORT_KINDS })
  @IsOptional()
  @IsIn(REPORT_KINDS, { message: 'Choose a report.' })
  kind?: ReportKind;

  @ApiPropertyOptional({ enum: SAVED_FILTER_TABS })
  @IsOptional()
  @IsIn(SAVED_FILTER_TABS, { message: 'Choose a report.' })
  tab?: SavedFilterTab;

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

  /** A relative period, saved by name and turned into dates each time the set opens. */
  @ApiPropertyOptional({ enum: SAVED_PERIODS, nullable: true })
  @IsOptional()
  @IsIn(SAVED_PERIODS, { message: 'Choose a valid period.' })
  period?: SavedPeriod | null;

  /** The recruiters a Compare set holds. */
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(RECRUITER_COMPARE_MAX, {
    message: `Choose at most ${RECRUITER_COMPARE_MAX} recruiters.`,
  })
  @IsUUID('all', { each: true, message: 'Choose valid recruiters.' })
  people?: string[];
}

export class ListSavedReportFiltersQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: REPORT_KINDS })
  @IsOptional()
  @IsIn(REPORT_KINDS, { message: 'Choose a report.' })
  kind?: ReportKind;

  /** A tab's sets (dropouts, workload, compare); without it the list holds only standard report sets. */
  @ApiPropertyOptional({ enum: SAVED_FILTER_TABS })
  @IsOptional()
  @IsIn(SAVED_FILTER_TABS, { message: 'Choose a report.' })
  tab?: SavedFilterTab;
}

export class SavedReportFilterResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: REPORT_KINDS })
  kind: ReportKind;

  /** Set for a dropouts, workload or compare set (then `kind` is RECRUITER). */
  @ApiProperty({ enum: SAVED_FILTER_TABS, nullable: true })
  tab: SavedFilterTab | null;

  @ApiProperty()
  name: string;

  @ApiProperty({ type: String, nullable: true })
  q: string | null;

  @ApiProperty({ type: String, nullable: true })
  status: string | null;

  @ApiProperty({ type: String, nullable: true })
  costCentre: string | null;

  @ApiProperty({ enum: SAVED_PERIODS, nullable: true })
  period: SavedPeriod | null;

  @ApiProperty({ type: [String] })
  people: string[];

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
