import { CANDIDATE_MERGE_REASON_MAX } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, IsUUID, MaxLength } from 'class-validator';
import { trim } from '../../common/text.js';

export class MergeCandidatesDto {
  @ApiProperty({
    format: 'uuid',
    description:
      'The duplicate record. It is archived; the record in the URL survives.',
  })
  @IsUUID('all', { message: 'Choose the duplicate candidate.' })
  loserId: string;

  @ApiProperty({
    example: 'Same person: registered twice with two numbers.',
    maxLength: CANDIDATE_MERGE_REASON_MAX,
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Give the reason for the merge.' })
  @MaxLength(CANDIDATE_MERGE_REASON_MAX, {
    message: `A reason can be at most ${CANDIDATE_MERGE_REASON_MAX} characters.`,
  })
  reason: string;
}
