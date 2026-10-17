import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsInt,
  Max,
  Min,
} from 'class-validator';

const MESSAGE = 'Choose days of the week, Sunday to Saturday.';

/** `PUT /leave-policy/weekly-offs`: the weekdays that are off for everyone, 0 = Sunday to 6 = Saturday. At least one day stays a working day. */
export class SetWeeklyOffsDto {
  @ApiProperty({ type: [Number], minimum: 0, maximum: 6, example: [0] })
  @IsArray({ message: MESSAGE })
  @ArrayMaxSize(6, {
    message: 'At least one day of the week must be a working day.',
  })
  @ArrayUnique({ message: MESSAGE })
  @IsInt({ each: true, message: MESSAGE })
  @Min(0, { each: true, message: MESSAGE })
  @Max(6, { each: true, message: MESSAGE })
  days: number[];
}
