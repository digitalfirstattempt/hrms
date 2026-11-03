import { CONTACT_NOTE_MAX } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { trim } from '../../common/text.js';

export class ReverseCandidateContactDto {
  @ApiProperty({
    example: 'Candidate asked to hear from us again.',
    maxLength: CONTACT_NOTE_MAX,
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Give the reason for the reversal.' })
  @MaxLength(CONTACT_NOTE_MAX, {
    message: `A reason can be at most ${CONTACT_NOTE_MAX} characters.`,
  })
  reason: string;
}
