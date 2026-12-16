import {
  POST_INTERVIEW_STATUSES,
  STAGES,
  type Page,
  type PostInterviewStatus,
  type Stage,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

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

/**
 * One row of Lineups (T-2471, Book1 LINEUPS): the candidate after the interview. The reference is the vendor the
 * candidate came from, else the owning recruiter. Dates are `YYYY-MM-DD`; money is paise. `payoutPaise` is the live
 * incentives of the joining the caller may read (a Recruiter their own), null before a joining. `clientFeePaise`,
 * `vendorPayoutPaise`, `billed` and `replacement` are sent to the Owner and Managers only: the keys are absent for
 * every other role (D-22475 lines 6 and 11).
 */
export class LineupRow {
  /** The submission id. */
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** The latest interview round's time; null when the candidate had none. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  interviewAt: string | null;

  /** When the row last changed (the list's order). */
  @ApiProperty({ format: 'date-time' })
  updatedAt: string;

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

  @ApiProperty({ type: Number, nullable: true })
  payoutPaise: number | null;

  /** The job's payment days, else the client's credit days. */
  @ApiProperty({ type: Number, nullable: true })
  paymentTermsDays: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  clientFeePaise?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  vendorPayoutPaise?: number | null;

  /** An invoice line in force covers the placement. */
  @ApiPropertyOptional()
  billed?: boolean;

  /** The joining is the original of a replacement case that is not cancelled. */
  @ApiPropertyOptional()
  replacement?: boolean;
}

/**
 * A page of Lineups. `clientFeeTotalPaise` (every row of the filter, not only this page) and `clientFeeTotalCapped`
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

  /** Left out when more than `FEE_TOTAL_CAP` joinings match the filter (then `clientFeeTotalCapped` is true). */
  @ApiPropertyOptional()
  clientFeeTotalPaise?: number;

  /** True when the filter matches too many joinings to total (T-2480); sent to the Owner and Managers only. */
  @ApiPropertyOptional()
  clientFeeTotalCapped?: boolean;
}
