import {
  CONTACT_CHANNELS,
  CONTACT_OUTCOMES,
  STAGES,
  type ContactChannel,
  type ContactOutcome,
  type Page,
  type Stage,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { CandidateNoteAuthor } from './candidate-note.response.js';

/** The newest logged contact of a candidate. */
export class ReengagementLastContact {
  @ApiProperty({ enum: CONTACT_CHANNELS })
  channel: ContactChannel;

  @ApiProperty({ enum: CONTACT_OUTCOMES })
  outcome: ContactOutcome;

  @ApiProperty({ type: CandidateNoteAuthor })
  contactedBy: CandidateNoteAuthor;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

/** The requirement the candidate was last submitted to, and how it ended. */
export class ReengagementLastSubmission {
  @ApiProperty({ type: String })
  requirementTitle: string;

  @ApiProperty({ type: String })
  clientName: string;

  @ApiProperty({ enum: STAGES })
  stage: Stage;

  /** The catalog reason a dropped submission recorded (T-882), if any. */
  @ApiProperty({ type: String, nullable: true })
  rejectionReason: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: string;
}

/** One past candidate who can be approached again (T-843, F-110). */
export class ReengagementItem {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ description: 'Human code number, shown as CAND-0001.' })
  code: number;

  @ApiProperty()
  name: string;

  @ApiProperty()
  phone: string;

  @ApiProperty({ type: String, nullable: true })
  email: string | null;

  @ApiProperty({ type: String, nullable: true })
  currentCompany: string | null;

  @ApiProperty({ type: String, nullable: true })
  currentLocation: string | null;

  @ApiProperty({ type: Number, nullable: true })
  experienceMonths: number | null;

  @ApiProperty({ type: Number, nullable: true })
  noticePeriodDays: number | null;

  @ApiProperty({ type: CandidateNoteAuthor })
  owner: CandidateNoteAuthor;

  @ApiProperty({ type: ReengagementLastSubmission, nullable: true })
  lastSubmission: ReengagementLastSubmission | null;

  @ApiProperty({ type: ReengagementLastContact, nullable: true })
  lastContact: ReengagementLastContact | null;

  @ApiProperty({ description: 'Logged contacts so far.' })
  contactCount: number;

  /** False inside the cool-down after a contact, so the web disables "Log contact"; the API refuses it too. */
  @ApiProperty()
  canContact: boolean;
}

export class ReengagementPage implements Page<ReengagementItem> {
  @ApiProperty({ type: [ReengagementItem] })
  items: ReengagementItem[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
