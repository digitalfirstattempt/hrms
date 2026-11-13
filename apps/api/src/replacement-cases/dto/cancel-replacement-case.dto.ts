import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { trim } from '../../common/text.js';

export const REPLACEMENT_REASON_MAX = 500;

export class CancelReplacementCaseDto {
  @ApiProperty({
    example: 'The client withdrew the opening.',
    maxLength: REPLACEMENT_REASON_MAX,
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Say why the replacement is cancelled.' })
  @MaxLength(REPLACEMENT_REASON_MAX)
  reason: string;
}
