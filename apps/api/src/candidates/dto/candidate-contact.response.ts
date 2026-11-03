import {
  CONTACT_CHANNELS,
  CONTACT_OUTCOMES,
  type ContactChannel,
  type ContactOutcome,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { CandidateNoteAuthor } from './candidate-note.response.js';

/** One logged attempt to contact a candidate again (T-843, F-110). */
export class CandidateContactResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: CONTACT_CHANNELS })
  channel: ContactChannel;

  @ApiProperty({ enum: CONTACT_OUTCOMES })
  outcome: ContactOutcome;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: CandidateNoteAuthor })
  contactedBy: CandidateNoteAuthor;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class CandidateContactPage implements Page<CandidateContactResponse> {
  @ApiProperty({ type: [CandidateContactResponse] })
  items: CandidateContactResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
