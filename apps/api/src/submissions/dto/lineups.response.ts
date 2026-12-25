import {
  POST_INTERVIEW_STATUSES,
  STAGES,
  SUBMISSION_STATUSES,
  VENDOR_EARNINGS_BUCKETS,
  type Page,
  type PostInterviewStatus,
  type Stage,
  type SubmissionStatus,
  type VendorEarningsBucket,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ExpectedIncentiveFields } from '../../incentives/dto/expected-incentive.response.js';

/** The candidate on a Lineups row (T-2471). `code` is shown as CAND-0001. */
export class LineupCandidate {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;

  @ApiProperty()
  phone: string;

  @ApiProperty({ type: String, nullable: true })
  currentLocation: string | null;
}

/** A client on a Lineups row. */
export class LineupClient {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** The job (client / process / position) on a Lineups row. `code` is shown as REQ-0001. */
export class LineupRequirement {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  title: string;

  @ApiProperty({ type: LineupClient })
  client: LineupClient;
}

/** A person or vendor named on a Lineups row (the reference). */
export class LineupRef {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** The dropped placement the row's joining replaces (T-2515), as on Joinings. */
export class LineupReplacementFor {
  @ApiProperty({ format: 'uuid' })
  joiningId: string;

  @ApiProperty()
  candidateName: string;
}

/**
 * One row of Lineups (T-2471, Book1 LINEUPS): the candidate after the interview. The reference is the vendor the
 * candidate came from, else the owning recruiter. Dates are `YYYY-MM-DD`; money is paise. `payoutPaise` is the live
 * incentives of the joining the caller may read (a Recruiter their own), null before a joining or while nothing is raised (then the
 * `expected...` fields say what to expect, T-2514); `dueOn` and
 * `dueInDays` are that payout's unpaid due day (T-2496). `replacement` is a label every role gets, with no money (D-22496).
 * `clientFeePaise`, `vendorPayoutPaise`, `billed`, `billable`, `replacementDays` and `replacementFor` are sent to the Owner and Managers only: the keys are
 * absent for every other role (D-22475 lines 6 and 11).
 */
export class LineupRow extends ExpectedIncentiveFields {
  /** The submission id. */
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** The latest interview round's time; null when the candidate had none. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  interviewAt: string | null;

  /** False when only the day of the interview is known (T-2157): the instant above is then the start of its India day. True otherwise. */
  @ApiProperty()
  interviewTimeSet: boolean;

  /** When the row last changed (the list's order). */
  @ApiProperty({ format: 'date-time' })
  updatedAt: string;

  /**
   * The Date column (T-2496, D-22496): the India day of the latest post-interview outcome change, else of the latest
   * move into the current stage; null when neither is recorded.
   */
  @ApiProperty({ type: String, nullable: true, description: 'YYYY-MM-DD' })
  lineupDate: string | null;

  @ApiProperty({ type: LineupCandidate })
  candidate: LineupCandidate;

  @ApiProperty({ type: LineupRequirement })
  requirement: LineupRequirement;

  /** The recruiter who owns the submission: they write the remark by reference. */
  @ApiProperty({ type: LineupRef })
  owner: LineupRef;

  @ApiProperty({ type: LineupRef, nullable: true })
  vendor: LineupRef | null;

  @ApiProperty({ enum: STAGES })
  stage: Stage;

  /** The status within the stage (T-2484): Dropped with Not interested shows "Not interested" (`lineupOutcomeParts`). */
  @ApiProperty({ enum: SUBMISSION_STATUSES, nullable: true })
  status: SubmissionStatus | null;

  @ApiProperty({ enum: POST_INTERVIEW_STATUSES, nullable: true })
  postInterviewStatus: PostInterviewStatus | null;

  /** The reason given with the outcome now shown (the latest change's note). */
  @ApiProperty({ type: String, nullable: true })
  postInterviewNote: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'YYYY-MM-DD' })
  joiningDate: string | null;

  @ApiProperty({ type: String, nullable: true })
  employeeCode: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'YYYY-MM-DD' })
  lastWorkingDay: string | null;

  /** The submission owner's remark by reference (staff). */
  @ApiProperty({ type: String, nullable: true })
  referenceRemark: string | null;

  /** The candidate's vendor's own remark, written from the vendor portal (T-2480); null for a staff candidate. */
  @ApiProperty({ type: String, nullable: true })
  vendorRemark: string | null;

  @ApiProperty({ type: String, nullable: true })
  managerRemark: string | null;

  /** The live incentives of the joining in the caller's payout scope; null with no joining or no live incentive (T-2484). */
  @ApiProperty({ type: Number, nullable: true })
  payoutPaise: number | null;

  /**
   * The job's approved payment days, else the client's credit days, else the agency default (T-2508): when the client pays the agency, shown as the client's
   * terms. Not what `dueOn` is counted from (D-22496).
   */
  @ApiProperty({ type: Number })
  paymentTermsDays: number;

  /**
   * Where the caller's live incentives on the joining stand, by the rule of My incentives' figures (T-2508, D-22508c):
   * EXPECTED until the client has paid, then DUE or OVERDUE; null with no payout.
   */
  @ApiProperty({ enum: VENDOR_EARNINGS_BUCKETS, nullable: true })
  payoutBucket: VendorEarningsBucket | null;

  /**
   * The earliest due day of the caller's incentives that are due or overdue (T-2496, T-2508), counted from the client's
   * lock-in days when raised; null with no payout, or while they wait for the client, are on hold or are paid.
   */
  @ApiProperty({ type: String, nullable: true, description: 'YYYY-MM-DD' })
  dueOn: string | null;

  /** Days from today (India) to `dueOn`: 0 is today, negative is overdue; null with no `dueOn`. */
  @ApiProperty({ type: Number, nullable: true })
  dueInDays: number | null;

  /** The joining is the original of a replacement case that is not cancelled: a label for every role (D-22496). */
  @ApiProperty()
  replacement: boolean;

  /**
   * The joining counts in a monthly slab incentive (T-2505, D-22505) of someone whose payout the caller reads (a
   * Recruiter: their own). A slab pays per month, so `payoutPaise` stays null for it: no amount is split per candidate.
   */
  @ApiProperty()
  inMonthlySlab: boolean;

  @ApiPropertyOptional({ type: Number, nullable: true })
  clientFeePaise?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  vendorPayoutPaise?: number | null;

  /** An invoice line in force covers the placement. */
  @ApiPropertyOptional()
  billed?: boolean;

  /**
   * The client fee is owed (T-2484, D-22484): a joining that is Joined or dropped outside the replacement period (or
   * inside it at a client whose drop rule is Full, T-2523); for a
   * client billed per selection, a selection at Selected or Joined (T-2505, D-22505), with or without a joining. False
   * for no placement, a joining not joined yet and any other drop inside the period: the fee is shown with a "Not billable" hint
   * and left out of the fee total. Sent with the fee only.
   */
  @ApiPropertyOptional()
  billable?: boolean;

  /**
   * The replacement period in days, the value Joinings shows (T-2515): the snapshot taken at Joined, else the approved
   * job's; null when there is none. Sent to the Owner and Managers only.
   */
  @ApiPropertyOptional({ type: 'integer', nullable: true })
  replacementDays?: number | null;

  /** The placement this row's joining replaces, through a replacement case (T-2515); null for none. Sent with the days. */
  @ApiPropertyOptional({ type: LineupReplacementFor, nullable: true })
  replacementFor?: LineupReplacementFor | null;
}

/**
 * A page of Lineups. `clientFeeTotalPaise` (every billable joining and per-selection
 * fee of the filter, each placement once, not only this page, T-2484, T-2505) and `clientFeeTotalCapped`
 * are sent to the Owner and Managers only.
 */
export class LineupPage implements Page<LineupRow> {
  @ApiProperty({ type: [LineupRow] })
  items: LineupRow[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** Left out when more than `FEE_TOTAL_CAP` billable placements match the filter (then `clientFeeTotalCapped` is true). */
  @ApiPropertyOptional()
  clientFeeTotalPaise?: number;

  /** True when the filter matches too many placements to total (T-2480); sent to the Owner and Managers only. */
  @ApiPropertyOptional()
  clientFeeTotalCapped?: boolean;
}
