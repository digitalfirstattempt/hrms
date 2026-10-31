import { MAX_DAILY_COUNT, MAX_DAILY_COUNT_REASON } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { trim } from '../../common/text.js';

const DAY_MESSAGE = 'Enter the day as YYYY-MM-DD.';

function countProperty() {
  return ApiProperty({ minimum: 0, maximum: MAX_DAILY_COUNT, example: 12 });
}

/**
 * The caller's four counts for one day. Saving the day again replaces all four; 0 means none. Whose day it is comes
 * from the session, never the body.
 */
export class SaveDailyCountDto {
  @ApiProperty({ type: String, example: '2026-10-14' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: DAY_MESSAGE })
  day: string;

  @countProperty()
  @Type(() => Number)
  @IsInt({ message: 'Calls must be a whole number.' })
  @Min(0, { message: 'Calls cannot be negative.' })
  @Max(MAX_DAILY_COUNT, {
    message: `Calls can be at most ${MAX_DAILY_COUNT}.`,
  })
  calls: number;

  @countProperty()
  @Type(() => Number)
  @IsInt({ message: 'Lineups must be a whole number.' })
  @Min(0, { message: 'Lineups cannot be negative.' })
  @Max(MAX_DAILY_COUNT, {
    message: `Lineups can be at most ${MAX_DAILY_COUNT}.`,
  })
  lineups: number;

  @countProperty()
  @Type(() => Number)
  @IsInt({ message: 'Interviews must be a whole number.' })
  @Min(0, { message: 'Interviews cannot be negative.' })
  @Max(MAX_DAILY_COUNT, {
    message: `Interviews can be at most ${MAX_DAILY_COUNT}.`,
  })
  interviews: number;

  @countProperty()
  @Type(() => Number)
  @IsInt({ message: 'Selections must be a whole number.' })
  @Min(0, { message: 'Selections cannot be negative.' })
  @Max(MAX_DAILY_COUNT, {
    message: `Selections can be at most ${MAX_DAILY_COUNT}.`,
  })
  selections: number;
}

/** An Owner correction of someone's day, in any month. The reason is kept with the audit row. */
export class CorrectDailyCountDto extends SaveDailyCountDto {
  @ApiProperty({ format: 'uuid', description: 'The person whose day it is.' })
  @IsUUID('all', { message: 'Choose a person.' })
  userId: string;

  @ApiProperty({ maxLength: MAX_DAILY_COUNT_REASON })
  @Transform(trim)
  @IsString({ message: 'Give a reason for the correction.' })
  @IsNotEmpty({ message: 'Give a reason for the correction.' })
  @MaxLength(MAX_DAILY_COUNT_REASON, {
    message: `The reason can be at most ${MAX_DAILY_COUNT_REASON} characters.`,
  })
  reason: string;
}
