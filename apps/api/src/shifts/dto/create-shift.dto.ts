import { SHIFT_NAME_MAX } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';
import { SHIFT_TIME_PATTERN } from '../../auth/shift.js';
import { trim } from '../../common/text.js';

/** `POST /shifts` (T-422, D-082). Owner only. */
export class CreateShiftDto {
  @ApiProperty({ maxLength: SHIFT_NAME_MAX, example: 'Morning' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter a name.' })
  @MaxLength(SHIFT_NAME_MAX, {
    message: `The name can be at most ${SHIFT_NAME_MAX} characters.`,
  })
  name: string;

  /** `HH:MM` 24-hour, India time. */
  @ApiProperty({ example: '09:30' })
  @Transform(trim)
  @Matches(SHIFT_TIME_PATTERN, {
    message: 'Enter the shift start as HH:MM, for example 09:30.',
  })
  shiftStart: string;

  /** `HH:MM` 24-hour, India time. An end before the start is an overnight shift. */
  @ApiProperty({ example: '18:30' })
  @Transform(trim)
  @Matches(SHIFT_TIME_PATTERN, {
    message: 'Enter the shift end as HH:MM, for example 18:30.',
  })
  shiftEnd: string;
}
