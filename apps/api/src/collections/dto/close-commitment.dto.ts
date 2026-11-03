import {
  COLLECTION_NOTE_MAX,
  COMMITMENT_OUTCOMES,
  type CommitmentOutcome,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { trimOrNull } from '../../common/text.js';

export class CloseCommitmentDto {
  @ApiProperty({ enum: COMMITMENT_OUTCOMES })
  @IsIn(COMMITMENT_OUTCOMES, {
    message: 'Choose Kept, Broken or Cancelled.',
  })
  outcome: CommitmentOutcome;

  @ApiPropertyOptional({
    type: String,
    maxLength: COLLECTION_NOTE_MAX,
    nullable: true,
  })
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(COLLECTION_NOTE_MAX)
  note?: string | null;
}
