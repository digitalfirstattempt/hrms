import {
  POST_INTERVIEW_STATUSES,
  STAGES,
  SUBMISSION_STATUSES,
  VENDOR_CANDIDATE_STATUSES,
  VENDOR_EARNINGS_BUCKETS,
  VENDOR_PAYOUT_WAITS,
  type Page,
  type PostInterviewStatus,
  type Stage,
  type SubmissionStatus,
  type VendorCandidateStatus,
  type VendorEarningsBucket,
  type VendorPayoutWait,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { VendorSubmissionJob } from './vendor-submission.response.js';

/**
 * One of the vendor's own candidates after the interview (T-2471, D-22471, Book1 LINEUPS vendor view). Only what the
 * vendor may see: its candidate's details, the job when the vendor may see it (T-2396) or put the row forward itself (D-22502), the
 * row's Date, the outcome or stage, the day joined (once Joined, D-22468; kept after a later drop, D-22502), the EMP ID and last working day of its own candidate's joining and
 * the Replacement label (T-2496, D-22496), both remarks, the Reference (its own login, never staff, T-2561) and its own
 * payout, due day and payment days. Never the client fee, billing or staff. `payoutPaise`, `dueOn`, `dueInDays` and
 * `paymentDays` are null, and `payoutAwaitsInvoice` is false, for a recruiter seat.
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

  /**
   * The row's Date (`YYYY-MM-DD`, India, T-2496, D-22496): the day of the latest outcome change, else of the latest
   * move into the current stage; null with neither. Separate from the interview time.
   */
  @ApiProperty({ type: String, nullable: true, example: '2026-12-13' })
  lineupDate: string | null;

  /** The latest interview round's time; null when there was none. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  interviewAt: string | null;

  /** False when only the day of the interview is known (T-2157): the instant above is then the start of its India day. True otherwise. */
  @ApiProperty()
  interviewTimeSet: boolean;

  /** Null for a job staff placed the candidate on and never shared; kept after a close, fill or unshare on the vendor's own row (D-22502). */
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

  /** How a Dropped row ended, the same word as My submissions (T-2507, `vendorCandidateStatus`); null at any other stage. */
  @ApiProperty({ enum: VENDOR_CANDIDATE_STATUSES, nullable: true })
  droppedAs: VendorCandidateStatus | null;

  /** The day joined (`YYYY-MM-DD`), at Joined and after a drop that followed it; null before Joined (D-22502). */
  @ApiProperty({ type: String, nullable: true, example: '2026-12-03' })
  joiningDate: string | null;

  /** The EMP ID the client gave its candidate on joining (T-2496); null before one is recorded. */
  @ApiProperty({ type: String, nullable: true })
  employeeCode: string | null;

  /** Its candidate's last working day (`YYYY-MM-DD`, T-2496); null while still working or before a joining. */
  @ApiProperty({ type: String, nullable: true, example: '2027-02-10' })
  lastWorkingDay: string | null;

  /** The joining is the original of a replacement case that is not cancelled: a label only, no money (D-22496). */
  @ApiProperty()
  replacement: boolean;

  /** The vendor's own remark (editable; T-2480, its own column, never the staff owner's remark). */
  @ApiProperty({ type: String, nullable: true })
  vendorRemark: string | null;

  /** The agency Manager's remark (read only). */
  @ApiProperty({ type: String, nullable: true })
  managerRemark: string | null;

  /**
   * Who at the vendor sent the candidate (T-2561, D-22561): the recruiter seat's name, else the vendor's own company
   * name (its main login, or a candidate no login sent). Never a member of the agency's staff.
   */
  @ApiProperty()
  reference: string;

  /**
   * True while the payout amount is not set because it is a share of the fee and the client is not invoiced yet
   * (T-2561). It carries no amount, percent or fee. False with a payout, for a joining that is not payable or for a seat.
   */
  @ApiProperty()
  payoutAwaitsInvoice: boolean;

  /** The live payout for this placement, amount plus adjustment, in paise; null before one is raised or for a seat. */
  @ApiProperty({ type: Number, nullable: true })
  payoutPaise: number | null;

  /** Where that payout stands, as on the Payouts page (T-2507, `payoutStanding`); null with no payout or for a seat. */
  @ApiProperty({ enum: VENDOR_EARNINGS_BUCKETS, nullable: true })
  payoutBucket: VendorEarningsBucket | null;

  /** The part of that payout due or overdue now, and the part still expected (T-2508); null with no payout or for a seat. */
  @ApiProperty({ type: Number, nullable: true })
  payoutPayablePaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  payoutExpectedPaise: number | null;

  /** What the expected part waits for (T-2508); null when nothing waits, with no payout or for a seat. */
  @ApiProperty({ enum: VENDOR_PAYOUT_WAITS, nullable: true })
  payoutWaitsFor: VendorPayoutWait | null;

  /** The day the payout falls due (`YYYY-MM-DD`, T-2507: `payableOn` of the Payouts page) while DUE or OVERDUE, or expected only for its replacement period; null while it waits for the client, held or paid, before one is raised or for a seat. */
  @ApiProperty({ type: String, nullable: true, example: '2027-01-30' })
  dueOn: string | null;

  /** Days from today (India) to `dueOn`: 0 is today, negative is overdue; null with no `dueOn`. */
  @ApiProperty({ type: Number, nullable: true })
  dueInDays: number | null;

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
