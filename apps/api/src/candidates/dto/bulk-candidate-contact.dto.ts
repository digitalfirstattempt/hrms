import {
  CONTACT_BULK_MAX,
  CONTACT_BULK_OUTCOMES,
  CONTACT_CHANNELS,
  CONTACT_NOTE_MAX,
  type ContactBulkOutcome,
  type ContactChannel,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { trimOrNull } from '../../common/text.js';

/**
 * `POST /candidate-contacts/bulk` (T-2458, D-22458a): the same contact logged for many candidates, such as No response
 * after a calling round. Only `CONTACT_BULK_OUTCOMES`, which all need a reason, so the note is required.
 */
export class BulkCandidateContactDto {
  @ApiProperty({
    type: [String],
    format: 'uuid',
    minItems: 1,
    maxItems: CONTACT_BULK_MAX,
  })
  @IsArray({ message: 'Choose the candidates to log the contact for.' })
  @ArrayNotEmpty({ message: 'Choose the candidates to log the contact for.' })
  @ArrayMaxSize(CONTACT_BULK_MAX, {
    message: `Log a contact for at most ${CONTACT_BULK_MAX} candidates at once.`,
  })
  @IsUUID('all', { each: true, message: 'Choose valid candidates.' })
  candidateIds: string[];

  @ApiProperty({ enum: CONTACT_CHANNELS })
  @IsIn(CONTACT_CHANNELS, { message: 'Choose how you reached the candidates.' })
  channel: ContactChannel;

  @ApiProperty({ enum: CONTACT_BULK_OUTCOMES })
  @IsIn(CONTACT_BULK_OUTCOMES, {
    message:
      'Choose No response, Not connected, Call back later, Not interested or Connected.',
  })
  outcome: ContactBulkOutcome;

  @ApiProperty({ type: String, maxLength: CONTACT_NOTE_MAX })
  @Transform(trimOrNull)
  @IsNotEmpty({ message: 'Give a reason for this outcome.' })
  @IsString()
  @MaxLength(CONTACT_NOTE_MAX, {
    message: `A note can be at most ${CONTACT_NOTE_MAX} characters.`,
  })
  note: string;
}

/** What happened to one candidate of a bulk log. */
export class BulkContactResult {
  @ApiProperty({ format: 'uuid' })
  candidateId: string;

  /** Set when this one was not logged (the API's sentence: not found, cool-down, in a pipeline); the others are not affected. */
  @ApiProperty({ type: String, nullable: true })
  error: string | null;
}

/** The answer to a bulk log: how many were logged and refused, and each candidate's result in the order sent. */
export class BulkContactResponse {
  @ApiProperty()
  logged: number;

  @ApiProperty()
  failed: number;

  @ApiProperty({ type: [BulkContactResult] })
  results: BulkContactResult[];
}
