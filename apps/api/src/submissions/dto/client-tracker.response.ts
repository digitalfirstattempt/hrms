import {
  POST_INTERVIEW_STATUSES,
  STAGES,
  SUBMISSION_STATUSES,
  type Page,
  type PostInterviewStatus,
  type Stage,
  type SubmissionStatus,
} from '@fa/shared';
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

/** A person (or client, or vendor) named on a tracker row. */
export class ClientTrackerPerson {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** The job the candidate was aligned to and its client (the Client column with no client chosen, T-2492). `code` is shown as REQ-0001. */
export class ClientTrackerRequirement {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  title: string;

  @ApiProperty({ type: ClientTrackerPerson })
  client: ClientTrackerPerson;
}

/**
 * One aligned candidate of a client (T-2465): who aligned them (`owner`), the vendor they came from, the stage and its
 * statuses (T-2492), the latest interview round and the client form answers as stored (a label snapshot per answered field).
 */
export class ClientTrackerRow {
  /** The submission id. */
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: STAGES })
  stage: Stage;

  /** The status within the stage (T-2492): Dropped with Not interested shows "Not interested" (`lineupStageLabel`). */
  @ApiProperty({ enum: SUBMISSION_STATUSES, nullable: true })
  status: SubmissionStatus | null;

  /** The outcome after the interview (T-2492), null until one is set. */
  @ApiProperty({ enum: POST_INTERVIEW_STATUSES, nullable: true })
  postInterviewStatus: PostInterviewStatus | null;

  /** When the candidate was put forward. */
  @ApiProperty({ format: 'date-time' })
  createdAt: string;

  /** Whether the client form is filled (T-2503): it has stored answers, or an interview was booked at a client that asks nothing (T-2519). */
  @ApiProperty()
  clientFormFilled: boolean;

  /** When the client form was first filled or last changed (T-2503); null when not filled, or filled before the time was kept. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  clientFormFilledAt: string | null;

  @ApiProperty({ type: ClientTrackerCandidate })
  candidate: ClientTrackerCandidate;

  @ApiProperty({ type: ClientTrackerRequirement })
  requirement: ClientTrackerRequirement;

  @ApiProperty({ type: ClientTrackerPerson })
  owner: ClientTrackerPerson;

  @ApiProperty({ type: ClientTrackerPerson, nullable: true })
  vendor: ClientTrackerPerson | null;

  /** The latest round, past or upcoming (a cancelled round never counts, D-22492); null when none was booked. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  interviewAt: string | null;

  /** False when only the day of the interview is known (T-2157): the instant above is then the start of its India day. True otherwise. */
  @ApiProperty()
  interviewTimeSet: boolean;

  /** True when `interviewAt` is a round still scheduled and still to come; false when it is past (or not scheduled). */
  @ApiProperty()
  interviewUpcoming: boolean;

  @ApiProperty({ type: [SubmissionClientFieldAnswer] })
  clientFieldAnswers: SubmissionClientFieldAnswer[];
}

/**
 * A page of the tracker, plus the client's live form fields in form order (the table's answer columns). The fields are
 * empty when no client is chosen (T-2492: the answer columns are one client's), and when the caller has no submission of
 * the client in scope (`total` 0), so they never describe a client the caller does not work with.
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

/** The clients, or the people who aligned candidates, the caller's tracker rows name (T-2503). */
export class ClientTrackerPersonPage implements Page<ClientTrackerPerson> {
  @ApiProperty({ type: [ClientTrackerPerson] })
  items: ClientTrackerPerson[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** One job of the tracker's position picker (T-2503). `code` is shown as REQ-0001. */
export class ClientTrackerRequirementOption {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  title: string;
}

export class ClientTrackerRequirementOptionPage implements Page<ClientTrackerRequirementOption> {
  @ApiProperty({ type: [ClientTrackerRequirementOption] })
  items: ClientTrackerRequirementOption[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
