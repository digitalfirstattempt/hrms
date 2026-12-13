import { STAGES, type Page, type Stage } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { ClientCustomFieldResponse } from '../../clients/dto/client-custom-fields.dto.js';
import { SubmissionClientFieldAnswer } from './submission.response.js';

/** The candidate as the client form asks for them (T-2465). `dateOfBirth` is `YYYY-MM-DD`. */
export class ClientTrackerCandidate {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;

  @ApiProperty()
  phone: string;

  @ApiProperty({ type: String, nullable: true })
  email: string | null;

  @ApiProperty({ type: String, nullable: true })
  education: string | null;

  /** Total experience in whole months; 0 is a fresher, null not recorded. */
  @ApiProperty({ type: Number, nullable: true })
  experienceMonths: number | null;

  @ApiProperty({ type: String, nullable: true })
  dateOfBirth: string | null;
}

/** The job the candidate was aligned to. `code` is shown as REQ-0001. */
export class ClientTrackerRequirement {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  title: string;
}

/** A person named on a tracker row. */
export class ClientTrackerPerson {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/**
 * One aligned candidate of a client (T-2465): who aligned them (`owner`), the vendor they came from, the interview (the
 * first one still to come, else the latest) and the client form answers as stored (a label snapshot per answered field).
 */
export class ClientTrackerRow {
  /** The submission id. */
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: STAGES })
  stage: Stage;

  /** When the candidate was put forward. */
  @ApiProperty({ format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: ClientTrackerCandidate })
  candidate: ClientTrackerCandidate;

  @ApiProperty({ type: ClientTrackerRequirement })
  requirement: ClientTrackerRequirement;

  @ApiProperty({ type: ClientTrackerPerson })
  owner: ClientTrackerPerson;

  @ApiProperty({ type: ClientTrackerPerson, nullable: true })
  vendor: ClientTrackerPerson | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  interviewAt: string | null;

  @ApiProperty({ type: [SubmissionClientFieldAnswer] })
  clientFieldAnswers: SubmissionClientFieldAnswer[];
}

/**
 * A page of the tracker, plus the client's live form fields in form order (the table's answer columns). The fields are
 * empty when the caller has no submission of the client in scope (`total` 0), so they never describe a client the caller
 * does not work with.
 */
export class ClientTrackerPage implements Page<ClientTrackerRow> {
  @ApiProperty({ type: [ClientCustomFieldResponse] })
  fields: ClientCustomFieldResponse[];

  @ApiProperty({ type: [ClientTrackerRow] })
  items: ClientTrackerRow[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
