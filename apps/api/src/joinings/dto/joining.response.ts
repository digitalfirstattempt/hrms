import {
  JOINING_STATUSES,
  STAGES,
  type JoiningStatus,
  type Page,
  type Stage,
  VENDOR_PAYOUT_STATUSES,
  type VendorPayoutStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  SubmissionCandidateSummary,
  SubmissionPerson,
  SubmissionRequirementSummary,
} from '../../submissions/dto/submission.response.js';

/** The pipeline card the joining is for. */
export class JoiningSubmissionSummary {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: STAGES })
  stage: Stage;

  @ApiProperty({ type: SubmissionCandidateSummary })
  candidate: SubmissionCandidateSummary;

  @ApiProperty({ type: SubmissionRequirementSummary })
  requirement: SubmissionRequirementSummary;
}

/** The vendor that sourced the joiner. */
export class JoiningVendorSummary {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;
}

/** Who confirmed the joining and when (T-2361): the latest move to Joined in the stage log. */
export class JoiningConfirmation {
  @ApiProperty({ type: SubmissionPerson })
  by: SubmissionPerson;

  @ApiProperty({ type: String, format: 'date-time' })
  at: string;
}

/** The holds on a joining's payouts (T-2362): its vendor payout and the recruiters' incentives a drop holds. */
export class JoiningPayoutHold {
  /** True when the joining's latest vendor payout in the caller's payout scope is on hold. */
  @ApiProperty()
  vendorPayoutHeld: boolean;

  /** True when an incentive earned by the joining, in the caller's incentive scope, is on hold. */
  @ApiProperty()
  incentiveHeld: boolean;

  /** Why: the vendor payout's hold reason, else the incentive's; null when nothing is held. */
  @ApiProperty({ type: String, nullable: true })
  reason: string | null;
}

/** The joining date of a selected candidate, and the body of create and update. */
export class JoiningResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** `YYYY-MM-DD`. */
  @ApiProperty({ example: '2026-11-03' })
  joiningDate: string;

  /** The offered annual CTC in integer paise; null until it is entered. */
  @ApiProperty({ type: 'integer', nullable: true })
  annualCtcPaise: number | null;

  /** The offered monthly take-home in integer paise; null until it is entered (T-1797, D-2230). */
  @ApiProperty({ type: 'integer', nullable: true })
  monthlyTakeHomePaise: number | null;

  /** The last day at the old employer, `YYYY-MM-DD`; null until known (T-1649). */
  @ApiProperty({ type: String, nullable: true, example: '2026-10-31' })
  lastWorkingDay: string | null;

  /**
   * Where the joining stands (T-2061, D-2190; T-2157, D-22157): read from the stage, `activeSince` and the stage log, see
   * `joiningStatusOf`. Pending, Joined confirmed and Not joined are the follow-up outcomes.
   */
  @ApiProperty({ enum: JOINING_STATUSES })
  status: JoiningStatus;

  /** The day a manager confirmed the joiner is working, `YYYY-MM-DD`; null until then (status Active). */
  @ApiProperty({ type: String, nullable: true, example: '2026-11-10' })
  activeSince: string | null;

  /** The day the person dropped, `YYYY-MM-DD`; null unless at Dropped. */
  @ApiProperty({ type: String, nullable: true, example: '2026-11-20' })
  droppedOn: string | null;

  /** The rejection reason given with the move to Dropped; null when none was given or not at Dropped. */
  @ApiProperty({ type: String, nullable: true })
  dropReason: string | null;

  /** The client's billing days when the joining was scheduled (T-802); kept even if the client changes later. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  billingDays: number;

  /** The day the placement matures for billing: `joiningDate` + `billingDays`, `YYYY-MM-DD`. */
  @ApiProperty({ example: '2026-12-03' })
  maturesOn: string;

  /** Joining-kit documents still pending, of `JOINING_DOCUMENT_TYPES` (T-768, D-121). */
  @ApiProperty({ type: 'integer', minimum: 0 })
  pendingDocuments: number;

  @ApiProperty({ type: JoiningSubmissionSummary })
  submission: JoiningSubmissionSummary;

  /** The recruiter on the placement. */
  @ApiProperty({ type: SubmissionPerson })
  recruiter: SubmissionPerson;

  /** The vendor that sourced the candidate, or null for one staff added (T-1638). */
  @ApiProperty({ type: JoiningVendorSummary, nullable: true })
  vendor: JoiningVendorSummary | null;

  /**
   * True when the caller decides this joining's outcome (T-2240, D-22240): the Owner, the client's Manager or its
   * onboarding owner. Only they confirm Not joined from Pending and write the final remark.
   */
  @ApiProperty()
  decidesOutcome: boolean;

  /**
   * True when the caller confirms Joined directly (T-2363, D-22363): the Owner or the client's onboarding owner. Anyone
   * else asks the onboarding owner with a stage-change request.
   */
  @ApiProperty()
  confirmsJoined: boolean;

  /** True when the candidate was moved to Joined and then to Dropped. */
  @ApiProperty()
  droppedAfterJoining: boolean;

  /**
   * The recruiter's preliminary remark (T-2157, Excel FLOW-036, D-22157b): the note of the latest move to Selected in
   * the stage log, edited there (`PATCH /submissions/:id/stage-changes/:changeId`). Null when that move had no note.
   */
  @ApiProperty({ type: String, nullable: true })
  preliminaryRemark: string | null;

  /** The id of that stage-log row, for the edit; null when the candidate never reached Selected. */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  preliminaryRemarkChangeId: string | null;

  /** The onboarding person's final remark on the outcome (T-2157); null until written. */
  @ApiProperty({ type: String, nullable: true })
  finalRemark: string | null;

  /** Who wrote the final remark; null when there is none (or the writer was removed). */
  @ApiProperty({ type: SubmissionPerson, nullable: true })
  finalRemarkBy: SubmissionPerson | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  finalRemarkAt: string | null;

  /** The client's employee ID for the joined candidate, the EMP ID (T-2361); null until entered. */
  @ApiProperty({ type: String, nullable: true })
  employeeCode: string | null;

  /**
   * The replacement period in days (T-2361): the snapshot taken at Joined, else the approved JD's live value. Null when
   * there is none, the JD is not approved, or the caller may not read replacement days (`canSeeReplacementDays`).
   */
  @ApiProperty({ type: 'integer', nullable: true })
  replacementDays: number | null;

  /**
   * The status of the joining's latest vendor payout in the caller's payout scope (T-2361, D-22361); null when there is
   * none. Left out for a role that may not read vendor payouts (`VENDOR_PAYOUT_READ_ROLES`).
   */
  @ApiPropertyOptional({ enum: VENDOR_PAYOUT_STATUSES, nullable: true })
  payoutStatus?: VendorPayoutStatus | null;

  /**
   * The stage the candidate was at before the latest move to Dropped, from the stage log (T-2362); null unless at
   * Dropped now, or when no such move is logged.
   */
  @ApiProperty({ enum: STAGES, nullable: true })
  previousStage: Stage | null;

  /**
   * Whether the drop owes the client a replacement (T-2362, D-22362): a replacement case that is not cancelled exists,
   * or the drop day lies inside the replacement period (`clauseRefusal`). Null unless at Dropped now, or when the caller
   * may not read replacement days and no case exists.
   */
  @ApiProperty({ type: Boolean, nullable: true })
  replacementRequired: boolean | null;

  /**
   * The payout holds on this joining (T-2362, D-22362). Left out for a role that may not read vendor payouts
   * (`VENDOR_PAYOUT_READ_ROLES`), like `payoutStatus`.
   */
  @ApiPropertyOptional({ type: JoiningPayoutHold })
  payoutHold?: JoiningPayoutHold;

  /** Who moved the candidate to Joined and when (T-2361); null unless at Joined now. */
  @ApiProperty({ type: JoiningConfirmation, nullable: true })
  joinedConfirmation: JoiningConfirmation | null;

  @ApiProperty({ type: SubmissionPerson })
  createdBy: SubmissionPerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

/** A placement's billing days after an override (T-806): all finance needs back, no candidate data. */
export class JoiningBillingDaysResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: 'integer', minimum: 0, maximum: 3650 })
  billingDays: number;

  /** `joiningDate` + `billingDays`, `YYYY-MM-DD`. */
  @ApiProperty({ example: '2026-12-03' })
  maturesOn: string;
}

export class JoiningPage implements Page<JoiningResponse> {
  @ApiProperty({ type: [JoiningResponse] })
  items: JoiningResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** One row of a joining's change log: who set or moved the date, from what to what. */
export class JoiningChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Null on the first row, when the date was set. */
  @ApiProperty({ type: String, nullable: true, example: '2026-11-03' })
  fromDate: string | null;

  @ApiProperty({ example: '2026-11-10' })
  toDate: string;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: SubmissionPerson })
  changedBy: SubmissionPerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class JoiningChangePage implements Page<JoiningChangeResponse> {
  @ApiProperty({ type: [JoiningChangeResponse] })
  items: JoiningChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
