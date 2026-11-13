import {
  CONTACT_CHANNELS,
  CONTACT_NOTE_MAX,
  CONTACT_OUTCOMES,
  contactNeedsReason,
  type ContactChannel,
  type ContactOutcome,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsNotEmpty,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { trimOrNull } from '../../common/text.js';

export class CreateCandidateContactDto {
  @ApiProperty({ enum: CONTACT_CHANNELS })
  @IsIn(CONTACT_CHANNELS, { message: 'Choose how you reached the candidate.' })
  channel: ContactChannel;

  @ApiProperty({ enum: CONTACT_OUTCOMES })
  @IsIn(CONTACT_OUTCOMES, { message: 'Choose what came of it.' })
  outcome: ContactOutcome;

  /** Required when the outcome needs a reason (Not connected, T-1647, FLOW-028); optional otherwise. */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: CONTACT_NOTE_MAX,
    example: 'Phone switched off, will try again tomorrow.',
  })
  @Transform(trimOrNull)
  @ValidateIf(
    (o: CreateCandidateContactDto) =>
      (o.note !== undefined && o.note !== null) ||
      ((CONTACT_OUTCOMES as readonly string[]).includes(o.outcome) &&
        contactNeedsReason(o.outcome)),
  )
  @IsNotEmpty({ message: 'Give the reason it did not connect.' })
  @IsString()
  @MaxLength(CONTACT_NOTE_MAX, {
    message: `A note can be at most ${CONTACT_NOTE_MAX} characters.`,
  })
  note?: string | null;
}
