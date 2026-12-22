import { ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Filters of a report (T-602, D-046). `from` and `to` are India business days, both inclusive;
 * they default to the first and the last day of this month. `q` matches the row's name (a job also its
 * client's name). `status` filters the rows themselves (client, job or vendor status) and is
 * checked against the report's own list in the service.
 */
export class ReportQuery extends PaginationQuery {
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
    description: 'Client, job or vendor status. Not every report has one.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  status?: string;

  @ApiPropertyOptional({
    description:
      'An invoice cost centre, matched whole and ignoring case. Only the Client billing report has one (T-1486).',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(80)
  costCentre?: string;

  @ApiPropertyOptional({
    enum: ['joinings'],
    description:
      'Most joinings first instead of by name. Only the Recruiter, Client and Vendor reports have it.',
  })
  @IsOptional()
  @IsIn(['joinings'], { message: 'Choose a valid sort order.' })
  sort?: 'joinings';
}

/** The same filters for the CSV export, which is not paged. */
export class ExportReportQuery extends OmitType(ReportQuery, [
  'page',
  'pageSize',
] as const) {}
