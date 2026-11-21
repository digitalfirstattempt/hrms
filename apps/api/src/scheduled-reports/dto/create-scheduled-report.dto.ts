import {
  REPORT_KINDS,
  SCHEDULE_FREQUENCIES,
  SCHEDULE_MAX_RECIPIENTS,
  SCHEDULE_MONTH_DAY_MAX,
  type ReportKind,
  type ScheduleFrequency,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { SHIFT_TIME_PATTERN } from '../../auth/shift.js';
import { PaginationQuery } from '../../common/pagination.query.js';
import { trimOrNull } from '../../common/text.js';

/**
 * A new schedule (T-811, F-075). The owner is the caller. `weekday` is needed for WEEKLY and
 * `dayOfMonth` for MONTHLY; the other one is ignored. `statusFilter` is checked against the report's
 * own list in the service.
 */
export class CreateScheduledReportDto {
  @ApiPropertyOptional({
    enum: REPORT_KINDS,
    description:
      'A standard report. Send exactly one of `kind` and `builderReportId`.',
  })
  @IsOptional()
  @IsIn(REPORT_KINDS, { message: 'Choose a report.' })
  kind?: ReportKind;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'One of your saved custom reports (T-2300).',
  })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a saved report.' })
  builderReportId?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'The report’s status or category filter. Empty means all.',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(40)
  statusFilter?: string | null;

  @ApiProperty({ enum: SCHEDULE_FREQUENCIES })
  @IsIn(SCHEDULE_FREQUENCIES, { message: 'Choose weekly or monthly.' })
  frequency: ScheduleFrequency;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: 7,
    description: 'ISO weekday, 1 Monday to 7 Sunday. Needed when weekly.',
  })
  @ValidateIf((o: { frequency?: string }) => o.frequency === 'WEEKLY')
  @IsInt({ message: 'Choose the weekday.' })
  @Min(1, { message: 'Choose the weekday.' })
  @Max(7, { message: 'Choose the weekday.' })
  weekday?: number;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: SCHEDULE_MONTH_DAY_MAX,
    description: 'Day of the month. Needed when monthly.',
  })
  @ValidateIf((o: { frequency?: string }) => o.frequency === 'MONTHLY')
  @IsInt({ message: 'Choose the day of the month.' })
  @Min(1, { message: 'Choose the day of the month.' })
  @Max(SCHEDULE_MONTH_DAY_MAX, {
    message: `Choose a day from 1 to ${SCHEDULE_MONTH_DAY_MAX}, so every month has it.`,
  })
  dayOfMonth?: number;

  @ApiProperty({
    example: '09:00',
    description: 'Time sent, HH:MM India time.',
  })
  @Transform(trimOrNull)
  @Matches(SHIFT_TIME_PATTERN, {
    message: 'Enter the time as HH:MM, for example 09:00.',
  })
  time: string;

  @ApiProperty({
    type: [String],
    format: 'uuid',
    minItems: 1,
    maxItems: SCHEDULE_MAX_RECIPIENTS,
  })
  @IsArray({ message: 'Choose who gets the report.' })
  @ArrayMinSize(1, { message: 'Choose at least one person.' })
  @ArrayMaxSize(SCHEDULE_MAX_RECIPIENTS, {
    message: `Choose at most ${SCHEDULE_MAX_RECIPIENTS} people.`,
  })
  @ArrayUnique({ message: 'Choose each person only once.' })
  @IsUUID('all', { each: true, message: 'Choose valid people.' })
  recipientIds: string[];
}

/** `GET /scheduled-reports/recipients`: `kind` keeps only the people that report may be mailed to (T-2100). */
export class ScheduleRecipientsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: REPORT_KINDS })
  @IsOptional()
  @IsIn(REPORT_KINDS, { message: 'Choose a report.' })
  kind?: ReportKind;

  /** A saved builder report: keeps only the people who may read all its columns (T-2300). */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a saved report.' })
  builderReportId?: string;
}
