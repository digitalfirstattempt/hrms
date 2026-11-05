import {
  TIMESHEET_DAY_MAX_MINUTES,
  TIMESHEET_DAY_STATUSES,
  TIMESHEET_MAX_DAYS,
  TIMESHEET_NOTE_MAX,
  type TimesheetDayStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { trimOrNull } from '../../common/text.js';

export class TimesheetDayInput {
  /** `YYYY-MM-DD`, inside the timesheet's month and the deployment's dates. */
  @ApiProperty({ type: String, format: 'date', example: '2026-11-03' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Enter the day as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real day as YYYY-MM-DD.' })
  day: string;

  @ApiProperty({ enum: TIMESHEET_DAY_STATUSES })
  @IsIn(TIMESHEET_DAY_STATUSES, { message: 'Choose a valid day status.' })
  status: TimesheetDayStatus;

  /** Only for PRESENT and HALF_DAY; `null` or missing means none recorded. */
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: TIMESHEET_DAY_MAX_MINUTES,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Worked minutes must be a whole number.' })
  @Min(0, { message: 'Worked minutes cannot be negative.' })
  @Max(TIMESHEET_DAY_MAX_MINUTES, {
    message: 'A day has at most 1440 minutes.',
  })
  workedMinutes?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(TIMESHEET_NOTE_MAX)
  note?: string | null;
}

/** Records or imports days. A day already on the timesheet is replaced; other days stay. */
export class SaveTimesheetDaysDto {
  @ApiProperty({ type: [TimesheetDayInput], maxItems: TIMESHEET_MAX_DAYS })
  @IsArray()
  @ArrayMinSize(1, { message: 'Send at least one day.' })
  @ArrayMaxSize(TIMESHEET_MAX_DAYS, {
    message: `Send at most ${TIMESHEET_MAX_DAYS} days.`,
  })
  @ValidateNested({ each: true })
  @Type(() => TimesheetDayInput)
  days: TimesheetDayInput[];
}
