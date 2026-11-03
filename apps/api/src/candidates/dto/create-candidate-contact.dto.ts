import {
  CONTACT_CHANNELS,
  CONTACT_NOTE_MAX,
  CONTACT_OUTCOMES,
  type ContactChannel,
  type ContactOutcome,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { trimOrNull } from '../../common/text.js';

export class CreateCandidateContactDto {
  @ApiProperty({ enum: CONTACT_CHANNELS })
  @IsIn(CONTACT_CHANNELS, { message: 'Choose how you reached the candidate.' })
  channel: ContactChannel;

  @ApiProperty({ enum: CONTACT_OUTCOMES })
  @IsIn(CONTACT_OUTCOMES, { message: 'Choose what came of it.' })
  outcome: ContactOutcome;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: CONTACT_NOTE_MAX,
    example: 'Open to Pune roles after March.',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(CONTACT_NOTE_MAX, {
    message: `A note can be at most ${CONTACT_NOTE_MAX} characters.`,
  })
  note?: string | null;
}
