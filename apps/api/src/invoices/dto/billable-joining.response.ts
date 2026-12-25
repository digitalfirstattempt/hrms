import { CLIENT_FEE_MODELS, type ClientFeeModel, type Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

export class BillableClient {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  /** Days after joining before a placement is billable; null = at once. */
  @ApiProperty({ type: Number, nullable: true })
  billingDays: number | null;

  /** Days after the invoice date its invoice falls due; null = the default due days (T-833, D-192). */
  @ApiProperty({ type: Number, nullable: true })
  creditDays: number | null;
}

export class BillableCandidate {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

export class BillableRequirement {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  title: string;
}

/** The placement a candidate replaces, when it is already billed and not credited (T-2506, D-22506). */
export class ReplacementBillingResponse {
  /** The dropped candidate, as their invoice line names them. */
  @ApiProperty()
  originalCandidateName: string;

  /** The invoice that bills them. */
  @ApiProperty()
  invoiceNumber: string;
}

/** An open replacement case at the client that a joined candidate may be the answer to (T-2525, D-22523). */
export class OpenReplacementCaseResponse {
  /** The dropped candidate of the case with the nearest deadline. */
  @ApiProperty()
  originalCandidateName: string;

  /** How many more open cases at the client the candidate could answer. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  moreCount: number;
}

/**
 * A candidate ready to be invoiced and on no live invoice: a joined one whose billing period is
 * over (client billed per joining), or a selected one whose billing period since the selection is
 * over (client billed per selection, D-052).
 */
export class BillableJoiningResponse {
  /** How the client is billed: tells which of `joiningId` and `selectedOn` is set. */
  @ApiProperty({ enum: CLIENT_FEE_MODELS })
  feeModel: ClientFeeModel;

  /** The submission. Send it in `CreateInvoiceDto.submissionIds` when `feeModel` is PER_SELECTION. */
  @ApiProperty({ format: 'uuid' })
  submissionId: string;

  /** The joining. Send it in `CreateInvoiceDto.joiningIds` when `feeModel` is PER_JOINING; null for a per-selection item. */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  joiningId: string | null;

  /** Business date, `YYYY-MM-DD`. Null for a per-selection item. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  joiningDate: string | null;

  /** The India day the submission was last moved to Selected, `YYYY-MM-DD`. Null for a per-joining item. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  selectedOn: string | null;

  /** The day it became billable: the joining date (or selection day) plus the client's billing days. */
  @ApiProperty({ type: String, format: 'date' })
  billableFrom: string;

  @ApiProperty({ type: BillableCandidate })
  candidate: BillableCandidate;

  @ApiProperty({ type: BillableRequirement })
  requirement: BillableRequirement;

  @ApiProperty({ type: BillableClient })
  client: BillableClient;

  /** The fee an invoice would bill: the requirement's own, else the client's. Null when none is agreed. */
  @ApiProperty({ type: Number, nullable: true })
  feePaise: number | null;

  /** Why it cannot be invoiced yet (no fee agreed, client has no GSTIN), or null. */
  @ApiProperty({ type: String, nullable: true })
  blockedReason: string | null;

  /**
   * Set when the candidate replaces a placement already billed on an invoice in force and not credited for the replacement
   * (T-2506): raising it needs `CreateInvoiceDto.confirmReplacementBilling`. Null otherwise.
   */
  @ApiProperty({ type: ReplacementBillingResponse, nullable: true })
  replacementBilling: ReplacementBillingResponse | null;

  /**
   * Set when the candidate has joined a client with an open replacement case not linked yet, and could be linked to it
   * (T-2525). A warning only: the raise never refuses for it. Null once this joining is linked or no case is open.
   */
  @ApiProperty({ type: OpenReplacementCaseResponse, nullable: true })
  openReplacementCase: OpenReplacementCaseResponse | null;
}

export class BillableJoiningPage implements Page<BillableJoiningResponse> {
  @ApiProperty({ type: [BillableJoiningResponse] })
  items: BillableJoiningResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** The Owner's setting `invoices.defaultDueDays`, so the raise form can say when an empty due date falls (Accounts cannot read the settings list). */
  @ApiProperty()
  defaultDueDays: number;

  /** The Owner's setting `invoices.gstRatePercent` (D-201), so the raise form can name the tax it adds (Accounts cannot read the settings list). */
  @ApiProperty({ example: 18 })
  gstRatePercent: number;
}
