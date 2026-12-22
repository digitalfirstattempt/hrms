import {
  INVOICE_STANDINGS,
  PAYOUT_JOINING_STATUSES,
  type PayoutJoiningStatus,
  VENDOR_COMMISSION_BLOCKERS,
  VENDOR_COMMISSION_ELIGIBILITIES,
  VENDOR_PAYOUT_APPROVAL_STATES,
  type VendorPayoutApprovalState,
  type VendorCommissionBlocker,
  type VendorCommissionEligibility,
  PAYMENT_METHODS,
  type InvoiceStanding,
  VENDOR_LIABILITY_REASONS,
  VENDOR_LIABILITY_RULES,
  VENDOR_LIABILITY_STATUSES,
  type VendorLiabilityReason,
  type VendorLiabilityRule,
  type VendorLiabilityStatus,
  VENDOR_PAYOUT_KINDS,
  VENDOR_PAYOUT_STATUSES,
  VENDOR_PAYOUT_WAITS,
  VENDOR_EARNINGS_BUCKETS,
  type VendorEarningsBucket,
  type Page,
  type PaymentMethod,
  type VendorPayoutKind,
  type VendorPayoutStatus,
  type VendorPayoutWait,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

/** What is owed and what has been paid over the payouts a list matches (cancelled ones count in neither). */
export class VendorPayoutTotals {
  @ApiProperty({ type: 'integer' })
  dueCount: number;

  /** What is still owed on the `DUE` payouts (amount plus adjustments less payments), integer paise: what is owed to the vendor. */
  @ApiProperty({ type: 'integer' })
  duePaise: number;

  @ApiProperty({ type: 'integer' })
  paidCount: number;

  /** The payments in force on `DUE` and `PAID` payouts, integer paise (before TDS). */
  @ApiProperty({ type: 'integer' })
  paidPaise: number;

  /** The earliest due day among the `DUE` payouts, `YYYY-MM-DD`; null when nothing is due. */
  @ApiProperty({ type: String, nullable: true, example: '2026-12-03' })
  nextDueOn: string | null;
}

/** The vendor a payout is for. */
export class VendorPayoutVendor {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code; show it as `VEN-0001`. */
  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;
}

/** The candidate whose joining the payout is for. */
export class VendorPayoutCandidate {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code; show it as `CAND-0001`. */
  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;
}

/**
 * The client invoice that billed this placement (D-100: shown beside the payout, which never
 * waits for it). Only an invoice the caller may read (`invoiceScope`); null otherwise or when the
 * placement is not billed yet.
 */
export class VendorPayoutInvoice {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** The statutory number, `FA/26-27/0001`. */
  @ApiProperty()
  number: string;

  @ApiProperty({ enum: INVOICE_STANDINGS })
  standing: InvoiceStanding;
}

/** One step of a claw-back taken off a later payout of the same vendor (T-2303, D-22303). */
export class LiabilityOffsetResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** The VPY number of the payout that took the part. */
  @ApiProperty({ type: 'integer' })
  payoutCode: number;

  @ApiProperty({ type: 'integer' })
  offsetPaise: number;

  /** What was still to recover after this step. */
  @ApiProperty({ type: 'integer' })
  balanceAfterPaise: number;

  @ApiProperty({ type: String, format: 'date-time' })
  at: string;

  @ApiProperty({ type: PersonSummary })
  by: PersonSummary;
}

/** A replacement liability on a payout (T-851, F-118, D-351): what the vendor owes back and how it was settled. */
export class VendorPayoutLiabilityResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: VENDOR_LIABILITY_REASONS })
  reason: VendorLiabilityReason;

  @ApiProperty({ enum: VENDOR_LIABILITY_RULES })
  rule: VendorLiabilityRule;

  @ApiProperty({ example: '2026-11-20' })
  droppedOn: string;

  @ApiProperty({ type: 'integer' })
  daysServed: number;

  @ApiProperty({ type: 'integer' })
  periodDays: number;

  @ApiProperty({ type: 'integer' })
  amountPaise: number;

  @ApiProperty({ enum: VENDOR_LIABILITY_STATUSES })
  status: VendorLiabilityStatus;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: PersonSummary })
  recordedBy: PersonSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  recordedAt: string;

  @ApiProperty({ type: PersonSummary, nullable: true })
  decidedBy: PersonSummary | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  decidedAt: string | null;

  @ApiProperty({ type: String, nullable: true })
  decisionNote: string | null;

  /** The part held back from what the payout still owed; null until approved. */
  @ApiProperty({ type: 'integer', nullable: true })
  reducedPaise: number | null;

  /** The part of already-paid money to take back; null until approved. */
  @ApiProperty({ type: 'integer', nullable: true })
  clawbackPaise: number | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  recoveredAt: string | null;

  @ApiProperty({ type: PersonSummary, nullable: true })
  recoveredBy: PersonSummary | null;

  @ApiProperty({ type: String, nullable: true })
  recoveryNote: string | null;

  /** The VPY number of the payout the claw-back was netted into; null when recovered by hand or still open (T-1080). */
  @ApiProperty({ type: 'integer', nullable: true })
  nettedIntoPayoutCode: number | null;

  /** The claw-back still to recover after every offset; 0 when cleared (T-2303). */
  @ApiProperty({ type: 'integer' })
  remainingPaise: number;

  /** Each part taken off a later payout, oldest first (T-2303). */
  @ApiProperty({ type: [LiabilityOffsetResponse] })
  offsets: LiabilityOffsetResponse[];
}

/** The live liability of a payout on the payments list: its state and the claw-back still to recover. */
export class VendorPayoutLiabilitySummary {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: VENDOR_LIABILITY_REASONS })
  reason: VendorLiabilityReason;

  @ApiProperty({ enum: VENDOR_LIABILITY_STATUSES })
  status: VendorLiabilityStatus;

  @ApiProperty({ type: 'integer' })
  amountPaise: number;

  /** Claw-back not yet recovered; 0 when none, recovered, or not yet approved. */
  @ApiProperty({ type: 'integer' })
  clawbackOpenPaise: number;
}

/**
 * One vendor payout (T-702, D-100) as staff see it: the terms it was raised under (a snapshot),
 * what it comes to, when it falls due and, once paid, the payment. Every amount is integer paise.
 */
export class VendorPayoutResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code; show it as `VPY-0001`. */
  @ApiProperty()
  code: number;

  @ApiProperty({ type: VendorPayoutVendor })
  vendor: VendorPayoutVendor;

  /** The day the candidate was dropped inside the replacement period (T-1081), `YYYY-MM-DD`, or null. */
  @ApiProperty({ example: '2026-11-03', nullable: true, type: String })
  droppedInPeriodOn: string | null;

  /** A drop inside the period with no liability recorded yet: the "Liability to record" flag (T-1081, D-926). */
  @ApiProperty()
  liabilityToRecord: boolean;

  /**
   * The claw-back the vendor still owes on other payouts, offered on a `DUE` payout (T-2320, D-22320); null when none or
   * the payout is not due. Nothing is deducted until it is netted.
   */
  @ApiProperty({ type: 'integer', nullable: true })
  vendorOpenClawbackPaise: number | null;

  /** The liability to net from with the "Net now" button (the oldest with a balance), or null. */
  @ApiProperty({ format: 'uuid', nullable: true, type: String })
  openClawbackLiabilityId: string | null;

  /** The live replacement liability (T-851), or null. */
  @ApiProperty({ type: VendorPayoutLiabilitySummary, nullable: true })
  liability: VendorPayoutLiabilitySummary | null;

  @ApiProperty({ type: VendorPayoutCandidate })
  candidate: VendorPayoutCandidate;

  /** The joining the payout follows, `YYYY-MM-DD`. */
  @ApiProperty({ example: '2026-11-03' })
  joiningDate: string;

  @ApiProperty({ enum: VENDOR_PAYOUT_KINDS })
  kind: VendorPayoutKind;

  /** The percentage of CTC, in basis points; set for `PERCENT_OF_CTC`. */
  @ApiProperty({ type: 'integer', nullable: true })
  basisPoints: number | null;

  /** The flat amount in paise; set for `FLAT`. */
  @ApiProperty({ type: 'integer', nullable: true })
  flatPaise: number | null;

  /** The offered annual CTC the amount was worked out from, in paise. */
  @ApiProperty({ type: 'integer', nullable: true })
  ctcPaise: number | null;

  /** The commission as it was raised. What is owed is this plus `adjustmentPaise`. */
  @ApiProperty({ type: 'integer' })
  amountPaise: number;

  /** The adjustments added up (T-852), signed paise; 0 for none. */
  @ApiProperty({ type: 'integer' })
  adjustmentPaise: number;

  /** The payments in force added up (T-852), gross paise (TDS included). */
  @ApiProperty({ type: 'integer' })
  paidPaise: number;

  /** Still owed: `amountPaise + adjustmentPaise - paidPaise`; 0 once `PAID`. */
  @ApiProperty({ type: 'integer' })
  outstandingPaise: number;

  /**
   * What the client's receipts so far release of the amount owed (T-1651, FLOW-046): the collected share of the
   * invoice in force, net of credit notes and write-offs, rounded down; never below `paidPaise`. Null when the
   * placement has no invoice the caller may read. Informational: eligibility still follows the agreement's conditions.
   */
  @ApiProperty({ type: 'integer', nullable: true })
  releasedPaise: number | null;

  /** `YYYY-MM-DD`: the latest client receipt on the invoice plus 7 days (T-1651, FLOW-047); null when none. */
  @ApiProperty({ type: String, nullable: true, example: '2026-12-02' })
  receiptDueOn: string | null;

  /** `YYYY-MM-DD`: the joining date plus the vendor's payout days at the time. */
  @ApiProperty({ example: '2026-12-03' })
  dueOn: string;

  @ApiProperty({ enum: VENDOR_PAYOUT_STATUSES })
  status: VendorPayoutStatus;

  /** Where the payout stands (T-2507): the bucket the vendor's own Payouts page shows; null when cancelled. */
  @ApiProperty({ enum: VENDOR_EARNINGS_BUCKETS, nullable: true })
  bucket: VendorEarningsBucket | null;

  /** The day the released, unpaid part falls due (T-2507, `payoutStanding`): while `bucket` is DUE or OVERDUE, and while it is EXPECTED only for its replacement period (T-2508); else null. `dueOn` is the earliest day by the terms. */
  @ApiProperty({ type: String, nullable: true, example: '2026-12-03' })
  payableOn: string | null;

  /** The part that is due or overdue now (T-2508); less than what is owed while the client has paid only a part. */
  @ApiProperty({ type: 'integer' })
  payablePaise: number;

  /** The part still owed that is not due yet; 0 when held, settled or all due (T-2508). */
  @ApiProperty({ type: 'integer' })
  expectedPaise: number;

  /** What `expectedPaise` waits for (T-2508): the client's payment, the end of the replacement period or a review; null when it is 0. */
  @ApiProperty({ enum: VENDOR_PAYOUT_WAITS, nullable: true })
  waitsFor: VendorPayoutWait | null;

  /** `YYYY-MM-DD`; set once paid in full (the date of the last payment). */
  @ApiProperty({ type: String, nullable: true })
  paidOn: string | null;

  @ApiProperty({ enum: PAYMENT_METHODS, nullable: true })
  method: PaymentMethod | null;

  @ApiProperty({ type: String, nullable: true })
  reference: string | null;

  @ApiProperty({ type: 'integer', nullable: true })
  tdsPaise: number | null;

  @ApiProperty({ type: String, nullable: true })
  vendorInvoiceNo: string | null;

  @ApiProperty({ type: PersonSummary, nullable: true })
  paidBy: PersonSummary | null;

  /** Why it was cancelled; set only on a cancelled payout. */
  @ApiProperty({ type: String, nullable: true })
  cancelledReason: string | null;

  @ApiProperty({ type: VendorPayoutInvoice, nullable: true })
  invoice: VendorPayoutInvoice | null;

  /** Whether the commission is safe to pay today (T-849, D-297; gated T-995, D-390); worked out on read, never stored. */
  @ApiProperty({ enum: VENDOR_COMMISSION_ELIGIBILITIES })
  eligibility: VendorCommissionEligibility;

  /** Why a `BLOCKED` payout is blocked (T-995); empty in every other state. */
  @ApiProperty({ enum: VENDOR_COMMISSION_BLOCKERS, isArray: true })
  blockedBy: VendorCommissionBlocker[];

  /** The commercial agreement version the payout was raised under (T-847, D-330); null = the vendor's standard terms. */
  @ApiProperty({ type: 'integer', nullable: true })
  agreementVersion: number | null;

  /** `YYYY-MM-DD`: joining date plus the replacement days of the terms the payout was raised under; null when none is agreed. The payout is not eligible before it (T-995, D-390). */
  @ApiProperty({ type: String, nullable: true, example: '2027-02-01' })
  replacementEndsOn: string | null;

  /** `YYYY-MM-DD`: the first day the replacement period is over and no longer holds the payout back (T-2439, D-22439: the day after `replacementEndsOn`); null when none is agreed. Show this day, never compare `replacementEndsOn` by hand. */
  @ApiProperty({ type: String, nullable: true, example: '2027-02-02' })
  replacementOverFrom: string | null;

  /** Where it stands in approval (T-850, D-325); worked out on read from the approval and hold columns and the due day. */
  @ApiProperty({ enum: VENDOR_PAYOUT_APPROVAL_STATES })
  approval: VendorPayoutApprovalState;

  /** When the payout was approved for payment; null when it is not approved. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  approvedAt: string | null;

  @ApiProperty({ type: PersonSummary, nullable: true })
  approvedBy: PersonSummary | null;

  /** When the payout was put on hold; null when it is not held. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  heldAt: string | null;

  @ApiProperty({ type: PersonSummary, nullable: true })
  heldBy: PersonSummary | null;

  /** Why it is held; set exactly when `heldAt` is. */
  @ApiProperty({ type: String, nullable: true })
  holdReason: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

/** What the payouts a list matches come to by approval state (T-850, D-325): count and still owed, paid and cancelled ones excluded. */
export class VendorPayoutApprovals {
  @ApiProperty({ type: 'integer' })
  pendingCount: number;

  @ApiProperty({ type: 'integer' })
  pendingPaise: number;

  @ApiProperty({ type: 'integer' })
  eligibleCount: number;

  @ApiProperty({ type: 'integer' })
  eligiblePaise: number;

  @ApiProperty({ type: 'integer' })
  approvedCount: number;

  @ApiProperty({ type: 'integer' })
  approvedPaise: number;

  @ApiProperty({ type: 'integer' })
  heldCount: number;

  @ApiProperty({ type: 'integer' })
  heldPaise: number;
}

/** What the payouts a list matches come to by eligibility (T-849, D-297); cancelled and settled ones count in neither. */
export class VendorPayoutCommission {
  /** `DUE` payouts safe to pay: due day and replacement period over, client invoice paid, no open liability (T-995, D-390). */
  @ApiProperty({ type: 'integer' })
  eligibleCount: number;

  /** What is still owed on them, integer paise. */
  @ApiProperty({ type: 'integer' })
  eligiblePaise: number;

  /** `DUE` payouts whose due day or replacement period end is after today. */
  @ApiProperty({ type: 'integer' })
  upcomingCount: number;

  /** What is still owed on them, integer paise. */
  @ApiProperty({ type: 'integer' })
  upcomingPaise: number;

  /** `DUE` payouts whose time has come but the client has not paid in full or a liability is undecided (T-995). */
  @ApiProperty({ type: 'integer' })
  blockedCount: number;

  /** What is still owed on them, integer paise. */
  @ApiProperty({ type: 'integer' })
  blockedPaise: number;
}

export class VendorPayoutPage implements Page<VendorPayoutResponse> {
  @ApiProperty({ type: [VendorPayoutResponse] })
  items: VendorPayoutResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** Over every payout the filters match, not just this page. */
  @ApiProperty({ type: VendorPayoutTotals })
  totals: VendorPayoutTotals;

  /** Over the same matches: what can be paid now and what is coming. */
  @ApiProperty({ type: VendorPayoutCommission })
  commission: VendorPayoutCommission;

  /** Over the same matches: the approval states (T-850). */
  @ApiProperty({ type: VendorPayoutApprovals })
  approvals: VendorPayoutApprovals;
}

/**
 * An approved replacement liability as the vendor sees it (T-1083, F-118, D-510): the vendor-safe reason, the
 * amount owed back and how it stands. Not the note, the decision note, who recorded, approved or recovered it, nor
 * the rule's internals. A proposed or rejected liability is not shown.
 */
export class PortalPayoutLiability {
  @ApiProperty({ enum: VENDOR_LIABILITY_REASONS })
  reason: VendorLiabilityReason;

  /** Vendor-safe wording of the reason (`VENDOR_LIABILITY_REASON_LABEL`). */
  @ApiProperty()
  reasonLabel: string;

  /** The day the candidate left, or the replacement was agreed. */
  @ApiProperty({ example: '2026-11-20' })
  droppedOn: string;

  /** The liability, integer paise. */
  @ApiProperty({ type: 'integer' })
  amountPaise: number;

  /** The part held back from what the payout still owed. */
  @ApiProperty({ type: 'integer' })
  heldBackPaise: number;

  /** The part of money already paid that the vendor is to refund, whether or not it is refunded yet. */
  @ApiProperty({ type: 'integer' })
  clawbackPaise: number;

  /** The part of that claw-back still to refund; 0 once recovered. */
  @ApiProperty({ type: 'integer' })
  clawbackOpenPaise: number;

  /** The day the claw-back was received; null while open or when there was none. */
  @ApiProperty({ type: String, nullable: true, example: '2026-12-01' })
  recoveredOn: string | null;
}

/**
 * One payout as the vendor itself sees it in the portal (T-702, D-041, D-100): its own candidate,
 * the rate and what is due when. Not the offered CTC, the client, the job, who recorded it or why
 * a payout was cancelled.
 */
export class PortalPayoutResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code; show it as `VPY-0001`. */
  @ApiProperty()
  code: number;

  /** The vendor's own candidate's name. */
  @ApiProperty()
  candidateName: string;

  @ApiProperty({ example: '2026-11-03' })
  joiningDate: string;

  /** Active, Dropped or Replaced (T-2334, FLOW-049): derived from the placement's drop and replacement case; no client or case detail. */
  @ApiProperty({ enum: PAYOUT_JOINING_STATUSES })
  joiningStatus: PayoutJoiningStatus;

  @ApiProperty({ enum: VENDOR_PAYOUT_KINDS })
  kind: VendorPayoutKind;

  @ApiProperty({ type: 'integer', nullable: true })
  basisPoints: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  flatPaise: number | null;

  @ApiProperty({ type: 'integer' })
  amountPaise: number;

  /** Adjustments added up, signed paise. */
  @ApiProperty({ type: 'integer' })
  adjustmentPaise: number;

  /** Payments in force added up, gross paise. */
  @ApiProperty({ type: 'integer' })
  paidPaise: number;

  @ApiProperty({ example: '2026-12-03' })
  dueOn: string;

  /** The last day of the replacement period stored on the payout (T-2308: the job's days, else the vendor's); null = none. */
  @ApiProperty({ type: String, nullable: true, example: '2027-03-03' })
  replacementEndsOn: string | null;

  @ApiProperty({ enum: VENDOR_PAYOUT_STATUSES })
  status: VendorPayoutStatus;

  /** The payout is on hold (a drop holds it until a replacement joins), so it is not payable yet. No reason is shown. */
  @ApiProperty()
  onHold: boolean;

  /** Which earnings figure the payout counts in (T-2412), from the same buckets as `GET /vendor-portal/payouts/earnings`; null when cancelled. */
  @ApiProperty({ enum: VENDOR_EARNINGS_BUCKETS, nullable: true })
  bucket: VendorEarningsBucket | null;

  /** The day the released, unpaid part falls due (T-2507, `payoutStanding`): while `bucket` is DUE or OVERDUE, and while it is EXPECTED only for its replacement period (T-2508); else null. `dueOn` is the earliest day by the terms. */
  @ApiProperty({ type: String, nullable: true, example: '2026-12-03' })
  payableOn: string | null;

  /** The part that is due or overdue now (T-2508); less than what is owed while the client has paid only a part. */
  @ApiProperty({ type: 'integer' })
  payablePaise: number;

  /** The part still owed that is not due yet; 0 when held, settled or all due (T-2508). */
  @ApiProperty({ type: 'integer' })
  expectedPaise: number;

  /** What `expectedPaise` waits for (T-2508): the client's payment, the end of the replacement period or a review; null when it is 0. */
  @ApiProperty({ enum: VENDOR_PAYOUT_WAITS, nullable: true })
  waitsFor: VendorPayoutWait | null;

  @ApiProperty({ type: String, nullable: true })
  paidOn: string | null;

  @ApiProperty({ enum: PAYMENT_METHODS, nullable: true })
  method: PaymentMethod | null;

  @ApiProperty({ type: String, nullable: true })
  reference: string | null;

  @ApiProperty({ type: 'integer', nullable: true })
  tdsPaise: number | null;

  @ApiProperty({ type: String, nullable: true })
  vendorInvoiceNo: string | null;

  /** The approved liability on this payout, if any (T-1083). */
  @ApiProperty({ type: PortalPayoutLiability, nullable: true })
  liability: PortalPayoutLiability | null;

  /** Number of the agreement version the payout was raised under; null when standard terms applied (T-1006). */
  @ApiProperty({ type: 'integer', nullable: true })
  agreementVersion: number | null;

  /** Whether that version carries a signed PDF the vendor can download (T-1006). */
  @ApiProperty()
  hasAgreementPdf: boolean;
}

export class PortalPayoutPage implements Page<PortalPayoutResponse> {
  @ApiProperty({ type: [PortalPayoutResponse] })
  items: PortalPayoutResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** Over all the vendor's payouts, whatever page is shown. */
  @ApiProperty({ type: VendorPayoutTotals })
  totals: VendorPayoutTotals;
}

/** One payment against a payout (T-852, D-255). */
export class VendorPayoutPaymentResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Gross paise, TDS included. */
  @ApiProperty({ type: 'integer' })
  amountPaise: number;

  @ApiProperty({ type: 'integer' })
  tdsPaise: number;

  /** `YYYY-MM-DD`. */
  @ApiProperty({ example: '2026-12-03' })
  paidOn: string;

  @ApiProperty({ enum: PAYMENT_METHODS })
  method: PaymentMethod;

  @ApiProperty({ type: String, nullable: true })
  reference: string | null;

  @ApiProperty({ type: String, nullable: true })
  vendorInvoiceNo: string | null;

  @ApiProperty({ type: PersonSummary })
  paidBy: PersonSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  /** Set once reversed; a reversed payment counts for nothing. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  reversedAt: string | null;

  @ApiProperty({ type: PersonSummary, nullable: true })
  reversedBy: PersonSummary | null;

  @ApiProperty({ type: String, nullable: true })
  reversalReason: string | null;
}

/** One adjustment to a payout (T-852, D-255): a deduction is negative, an addition positive. */
export class VendorPayoutAdjustmentResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: 'integer' })
  amountPaise: number;

  @ApiProperty()
  reason: string;

  @ApiProperty({ type: PersonSummary })
  by: PersonSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

/** What one client receipt day releases of the payout and when that part falls due (T-1711, FLOW-046/047, D-2220). */
export class VendorPayoutReleaseResponse {
  /** `YYYY-MM-DD` the client paid (one row per day). */
  @ApiProperty({ type: String, format: 'date', example: '2026-11-25' })
  receivedOn: string;

  /** `YYYY-MM-DD`: the receipt date plus 7 days. */
  @ApiProperty({ type: String, format: 'date', example: '2026-12-02' })
  dueOn: string;

  /** The part of the payout this receipt releases. */
  @ApiProperty({ type: 'integer' })
  releasedPaise: number;

  /** What the receipts up to this one release together. */
  @ApiProperty({ type: 'integer' })
  cumulativePaise: number;
}

/** The payments and adjustments of one payout, oldest first (T-852, D-255). Reversed payments are included. */
export class VendorPayoutLedgerResponse {
  /**
   * The release receipt by receipt, oldest first (T-1711): derived from the live client receipts on the placement's
   * invoice. Empty when the invoice has none, or the caller may not read the invoice. A cancelled payout releases nothing.
   */
  @ApiProperty({ type: [VendorPayoutReleaseResponse] })
  releases: VendorPayoutReleaseResponse[];

  @ApiProperty({ type: [VendorPayoutLiabilityResponse] })
  liabilities: VendorPayoutLiabilityResponse[];

  @ApiProperty({ type: [VendorPayoutPaymentResponse] })
  payments: VendorPayoutPaymentResponse[];

  @ApiProperty({ type: [VendorPayoutAdjustmentResponse] })
  adjustments: VendorPayoutAdjustmentResponse[];
}
