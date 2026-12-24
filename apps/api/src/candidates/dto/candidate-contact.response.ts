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

  /** When the Owner reversed this do-not-contact, if they did. Only a do-not-contact row can be reversed. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  reversedAt: string | null;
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

  /** False while something blocks every new contact by this caller; the web disables its form and shows `blockedReason`. */
  @ApiProperty()
  canContact: boolean;

  /** Why some or all outcomes are refused now; null when all are allowed. */
  @ApiProperty({ type: String, nullable: true })
  blockedReason: string | null;

  /** The outcomes this caller may log now (T-2520): after too many tries without an answer, only an answer. */
  @ApiProperty({ enum: CONTACT_OUTCOMES, isArray: true })
  allowedOutcomes: ContactOutcome[];
}
