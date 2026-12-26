import {
  INVOICE_STATUSES,
  type InvoiceStatus,
  JOINING_STATUSES,
  STAGES,
  type JoiningStatus,
  type Page,
  type Stage,
  VENDOR_PAYOUT_STATUSES,
  type VendorPayoutStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ExpectedIncentiveFields } from '../../incentives/dto/expected-incentive.response.js';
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

/** The in-force invoice line of a joining (T-2464, D-22464a): its invoice, derived, never stored. */
export class JoiningBilling {
  @ApiProperty({ format: 'uuid' })
  invoiceId: string;

  /** The statutory invoice number, `FA/26-27/0001`. */
  @ApiProperty()
  invoiceNumber: string;

  @ApiProperty({ enum: INVOICE_STATUSES })
  invoiceStatus: InvoiceStatus;
}

/** The dropped placement this joining replaces (T-2464): the original joining of its replacement case. */
export class JoiningReplacementFor {
  @ApiProperty({ format: 'uuid' })
  joiningId: string;

  @ApiProperty()
  candidateName: string;
}

/**
 * The money of one joining for leadership and Accounts (T-2464, D-22464a), the same numbers as
 * `GET /joinings/:id/payouts`: the client fee, the latest live vendor payout, the sum of the live incentives (with
 * what is expected and not raised yet apart, T-2514), and the payment terms the invoice is due after.
 */
export class JoiningAmounts extends ExpectedIncentiveFields {
  /** The client fee in integer paise (`expectedAmount`); null when it cannot be priced yet. */
  @ApiProperty({ type: 'integer', nullable: true })
  clientFeePaise: number | null;

  /** The latest vendor payout that is not cancelled, amount plus adjustment, integer paise; null when there is none. */
  @ApiProperty({ type: 'integer', nullable: true })
  vendorPayoutPaise: number | null;

  /** The sum of the joining's pending, approved and paid incentives, integer paise; null when none is raised (T-2514). */
  @ApiProperty({ type: 'integer', nullable: true })
  incentivePaise: number | null;

  /** The joining counts in a monthly or closure slab, which pays per month, so it has no amount of its own (T-2514). */
  @ApiProperty()
  inMonthlySlab: boolean;

  /** The days the invoice is due after: the JD's payment terms copied at Joined, else the client's credit days, else the agency default (T-2508). */
  @ApiProperty({ type: 'integer' })
  paymentTermsDays: number;
}

/** The joining date of a selected candidate, and the body of create and update. */
export class JoiningResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /**
   * The Date column, the same day as on Lineups (T-2515, D-22496): the India day of the latest post-interview outcome
   * change, else of the latest move into the current stage; null when neither is recorded.
   */
  @ApiProperty({ type: String, nullable: true, example: '2026-11-01' })
  lineupDate: string | null;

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
   * onboarding owner. Only they confirm Not joined from Pending, move someone who joined and dropped
   * back to Joined (T-2541, D-22541) and write the final remark.
   */
  @ApiProperty()
  decidesOutcome: boolean;

  /**
   * True when the caller confirms Joined directly (T-2363, D-22363): the Owner or the client's onboarding owner. Anyone
   * else asks the onboarding owner with a stage-change request.
   */
  @ApiProperty()
  confirmsJoined: boolean;

  /**
   * True when the caller drops someone who joined directly (T-2516, D-22516): the Owner or the client's Manager. Anyone else
   * asks the Manager with a stage-change request.
   */
  @ApiProperty()
  decidesStage: boolean;

  /**
   * The joiner's phone number, 10 digits (T-2482, D-22482). Left out (never null) for a role that does not open Lineups
   * (`seesJoinerContact`: Accounts).
   */
  @ApiPropertyOptional()
  candidatePhone?: string;

  /** The joiner's current location (T-2482); null when not entered. Left out like `candidatePhone`. */
  @ApiPropertyOptional({ type: String, nullable: true })
  candidateLocation?: string | null;

  /** The remark by reference on the submission, written on Lineups by its owner (T-2471); null when none. */
  @ApiProperty({ type: String, nullable: true })
  referenceRemark: string | null;

  /** The manager's remark on the submission, written on Lineups by the Owner or a Manager (T-2471); null when none. */
  @ApiProperty({ type: String, nullable: true })
  managerRemark: string | null;

  /** The vendor's own remark on the submission, written in the vendor portal (T-2480, T-2484); null when none. */
  @ApiProperty({ type: String, nullable: true })
  vendorRemark: string | null;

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

  /** The invoice this placement is on (T-2464): its in-force line (not archived, invoice not void); null when not billed. */
  @ApiProperty({ type: JoiningBilling, nullable: true })
  billing: JoiningBilling | null;

  /** The placement this joining replaces, through a replacement case (T-2464); null when it replaces none, or a vendor's candidate the caller may not see (T-2486a). */
  @ApiProperty({ type: JoiningReplacementFor, nullable: true })
  replacementFor: JoiningReplacementFor | null;

  /**
   * The joining's money (T-2464, D-22464a). Left out (never null) for a role outside `JOINING_PAYOUT_ALL_ROLES`, like
   * the client fee on `GET /joinings/:id/payouts`.
   */
  @ApiPropertyOptional({ type: JoiningAmounts })
  amounts?: JoiningAmounts;

  /**
   * Whether the client fee in `amounts` is owed (T-2508, D-22508a), so whether the filter total counts it: joined, or
   * dropped outside the replacement period, or inside it at a client whose drop rule is Full (T-2523); for a client billed per selection, a live selection. Sent with `amounts`.
   */
  @ApiPropertyOptional()
  billable?: boolean;

  /**
   * The first day the placement is in the Raise invoice list (T-2515, `invoiceableFrom`), `YYYY-MM-DD`; null when it is
   * not billable or already on an invoice. Sent with `billable`.
   */
  @ApiPropertyOptional({ type: String, nullable: true, example: '2026-12-03' })
  billableOn?: string | null;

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

  /**
   * The client fee of every billable joining of the filter (T-2484, D-22484: Joined, or dropped outside the replacement
   * period), not only this page, integer paise. Sent to `JOINING_PAYOUT_ALL_ROLES` only; left out over the cap.
   */
  @ApiPropertyOptional({ type: 'integer' })
  clientFeeTotalPaise?: number;

  /** The latest live vendor payout (amount plus adjustment) of the same joinings, integer paise; left out like the fee. */
  @ApiPropertyOptional({ type: 'integer' })
  vendorPayoutTotalPaise?: number;

  /** The raised live incentives (recruiter payout) of the same joinings in the caller's payout scope, integer paise; an expected amount is never in it (T-2514). */
  @ApiPropertyOptional({ type: 'integer' })
  recruiterPayoutTotalPaise?: number;

  /**
   * True when more than `FEE_TOTAL_CAP` billable joinings match, so no total is sent (never a partial sum). Left out,
   * with the totals, for a role that may not see them.
   */
  @ApiPropertyOptional()
  moneyTotalCapped?: boolean;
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
