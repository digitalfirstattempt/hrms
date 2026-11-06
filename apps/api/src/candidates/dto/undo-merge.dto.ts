import { CANDIDATE_MERGE_REASON_MAX } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { trim } from '../../common/text.js';

export class UndoMergeDto {
  @ApiProperty({
    example: 'Merged the wrong pair: two different people.',
    maxLength: CANDIDATE_MERGE_REASON_MAX,
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Give the reason for the undo.' })
  @MaxLength(CANDIDATE_MERGE_REASON_MAX, {
    message: `A reason can be at most ${CANDIDATE_MERGE_REASON_MAX} characters.`,
  })
  reason: string;
}
