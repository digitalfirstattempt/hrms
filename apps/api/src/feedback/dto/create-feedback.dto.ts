import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { trim } from '../../common/text.transform.js';

/** Today's update. The author and the day come from the session and the clock, never the body. */
export class CreateFeedbackDto {
  @ApiProperty({
    maxLength: 2000,
    example:
      'Called 40 candidates, 6 CVs submitted, 2 interviews set for Monday.',
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Write your update for today.' })
  @MaxLength(2000, {
    message: 'Keep your update to 2000 characters or fewer.',
  })
  body: string;
}
