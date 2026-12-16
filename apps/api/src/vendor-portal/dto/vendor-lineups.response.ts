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
import { VendorSubmissionJob } from './vendor-submission.response.js';

/**
 * One of the vendor's own candidates after the interview (T-2471, D-22471, Book1 LINEUPS vendor view). Only what the
 * vendor may see: its candidate's details, the job when the vendor may see it (`job`, the T-2396 rule), the outcome
 * or stage, the day joined (once Joined, D-22468), both remarks, and its own payout and payment days. Never the client
 * fee, billing, staff, EMP ID or last working day. `payoutPaise` and `paymentDays` are null for a recruiter seat.
 */
export class VendorLineupRow {
  /** The submission id. */
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  candidateId: string;

  @ApiProperty()
  name: string;

  /** 10 digits (D-025). */
  @ApiProperty({ example: '9876543210' })
  phone: string;

  @ApiProperty({ type: String, nullable: true })
  currentLocation: string | null;

  /** The latest interview round's time; null when there was none. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  interviewAt: string | null;

  @ApiProperty({ type: VendorSubmissionJob, nullable: true })
  job: VendorSubmissionJob | null;

  @ApiProperty({ enum: STAGES })
  stage: Stage;

  /** The agency's name for the stage. */
  @ApiProperty()
  stageLabel: string;

  /** The status within the stage (T-2484): Dropped with Not interested shows "Not interested" (`lineupOutcomeLabel`). */
  @ApiProperty({ enum: SUBMISSION_STATUSES, nullable: true })
  status: SubmissionStatus | null;

  @ApiProperty({ enum: POST_INTERVIEW_STATUSES, nullable: true })
  postInterviewStatus: PostInterviewStatus | null;

  @ApiProperty({ type: String, nullable: true, example: '2026-12-03' })
  joiningDate: string | null;

  /** The vendor's own remark (editable; T-2480, its own column, never the staff owner's remark). */
  @ApiProperty({ type: String, nullable: true })
  vendorRemark: string | null;

  /** The agency Manager's remark (read only). */
  @ApiProperty({ type: String, nullable: true })
  managerRemark: string | null;

  /** The live payout for this placement, amount plus adjustment, in paise; null before one is raised or for a seat. */
  @ApiProperty({ type: Number, nullable: true })
  payoutPaise: number | null;

  /** Days after joining the payout falls due under the vendor's terms; null when none agreed or for a seat. */
  @ApiProperty({ type: Number, nullable: true })
  paymentDays: number | null;
}

export class VendorLineupPage implements Page<VendorLineupRow> {
  @ApiProperty({ type: [VendorLineupRow] })
  items: VendorLineupRow[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
