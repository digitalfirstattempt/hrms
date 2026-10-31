import { CANDIDATE_NOTE_MAX } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { trim } from '../../common/text.js';

export class CreateCandidateNoteDto {
  @ApiProperty({
    example: 'Called, will confirm the notice period by Friday.',
    maxLength: CANDIDATE_NOTE_MAX,
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Write the note.' })
  @MaxLength(CANDIDATE_NOTE_MAX, {
    message: `A note can be at most ${CANDIDATE_NOTE_MAX} characters.`,
  })
  body: string;
}
