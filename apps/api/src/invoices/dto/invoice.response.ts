import {
  CLIENT_COMMERCIAL_MODELS,
  INVOICE_KINDS,
  INVOICE_LINE_KINDS,
  INVOICE_STANDINGS,
  INVOICE_STATUSES,
  MINIMUM_EXCEPTION_KINDS,
  SITE_TAX_TREATMENTS,
  STAFFING_FEE_BASES,
  type ClientCommercialModel,
  type InvoiceKind,
  type InvoiceLineKind,
  type StaffingFeeBase,
  type InvoiceStanding,
  type InvoiceStatus,
  type MinimumExceptionKind,
  type SiteTaxTreatment,
  type Page,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';
import { ReplacementBillingResponse } from './billable-joining.response.js';

/** The client an invoice is addressed to. */
export class InvoiceClient {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** The name at the time the invoice was raised. */
  @ApiProperty()
  name: string;
}

/** The first billed joining, for the list row ("Deepa · Sales executive, +2 more"). */
export class InvoiceFirstLine {
  @ApiProperty()
  candidateName: string;

  @ApiProperty()
  requirementTitle: string;
}

/**
 * What a staffing invoice was priced on (T-901, D-349), stored with it: the fee terms in force on the month (the rate, not
 * today's), the people and costs counted, and the fee worked out. A later fee revision never changes it.
 */
/** The minimum billing that applied to a staffing month, as it was when the invoice was raised (T-896, D-374). */
export class StaffingMinimumBasisResponse {
  @ApiProperty({ type: Number, nullable: true })
  minMonthlyPaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  minHeadcount: number | null;

  /** People short of the commitment, billed at the per-head rate. */
  @ApiProperty()
  commitmentHeads: number;

  @ApiProperty()
  commitmentPaise: number;

  /** What the fee fell short of the monthly minimum by. */
  @ApiProperty()
  topUpPaise: number;

  /** The retainer netted off the minimum monthly charge (T-1907); 0 when none. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  retainerPaise: number;

  /** The month's exception that changed the standing figures, if any. */
  @ApiProperty({ enum: MINIMUM_EXCEPTION_KINDS, nullable: true })
  exception: MinimumExceptionKind | null;
}

/** One stretch of a month split by a rate revision, with the revision that priced it (T-1017). */
export class StaffingRatePartResponse {
  @ApiProperty({ type: String, format: 'date' })
  from: string;

  @ApiProperty()
  days: number;

  /** Null when the client never had a dated revision. */
  @ApiProperty({ type: String, nullable: true })
  revisionId: string | null;
}

/** A site billed at its own rate instead of the contract's (T-2074, D-2231), as it was when the invoice was raised. */
export class StaffingSiteRateResponse {
  @ApiProperty()
  site: string;

  /** The site's fee per head in paise; null when the rate is a percentage. */
  @ApiProperty({ type: 'integer', nullable: true })
  ratePaise: number | null;

  /** The site's markup or margin in basis points; null when the rate is per head. */
  @ApiProperty({ type: 'integer', nullable: true })
  rateBasisPoints: number | null;
}

export class StaffingBasisResponse {
  /** The month billed, `YYYY-MM`. */
  @ApiProperty()
  month: string;

  @ApiProperty({ enum: CLIENT_COMMERCIAL_MODELS })
  model: ClientCommercialModel;

  /** The per-head rate, the retainer or the margin amount of the terms, integer paise. */
  @ApiProperty({ type: Number, nullable: true })
  ratePaise: number | null;

  /** The markup or margin of the terms, basis points. */
  @ApiProperty({ type: Number, nullable: true })
  rateBasisPoints: number | null;

  @ApiProperty({ enum: STAFFING_FEE_BASES, nullable: true })
  feeBase: StaffingFeeBase | null;

  /** The day the terms in force began; null when the client never had a dated revision. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  effectiveFrom: string | null;

  /** Every revision that priced a stretch of the month, when a revision started inside it; absent otherwise. */
  @ApiPropertyOptional({ type: [StaffingRatePartResponse] })
  rateParts?: StaffingRatePartResponse[];

  /** The sites priced at their own rate (T-2074); absent when every site took the contract price. */
  @ApiPropertyOptional({ type: [StaffingSiteRateResponse] })
  siteRates?: StaffingSiteRateResponse[];

  /** People billed: client-approved timesheet and a payslip for the month. */
  @ApiProperty()
  headcount: number;

  /** People on the client that month who were left out (no client-approved timesheet or no payslip). */
  @ApiProperty()
  excludedHeadcount: number;

  /** Gross pay: salary, benefits and adjustments of the billed people, integer paise. */
  @ApiProperty()
  grossPaise: number;

  @ApiProperty()
  employerContributionsPaise: number;

  /** What the percentage was taken of; 0 for per head and retainer. */
  @ApiProperty()
  basePaise: number;

  /** The service fee over every site. */
  @ApiProperty()
  serviceFeePaise: number;

  /** The employer cost passed through at cost (cost plus only). */
  @ApiProperty()
  passThroughPaise: number;

  /** The signed adjustments typed in when it was raised. */
  @ApiProperty()
  adjustmentsPaise: number;

  /** Overtime, incentives and reimbursements billed: their cost, and the markup on it (T-906, D-388); 0 when none, and on invoices raised before. */
  @ApiProperty()
  extrasCostPaise: number;

  @ApiProperty()
  extrasMarkupPaise: number;

  /** The quarterly commitment shortfall billed on this invoice, 0 when none (T-1150, D-1133). */
  @ApiProperty()
  quarterTrueUpPaise: number;

  /** Null when no minimum applied to the month, and on invoices raised before minimum billing. */
  @ApiProperty({ type: StaffingMinimumBasisResponse, nullable: true })
  minimum: StaffingMinimumBasisResponse | null;
}

/** An invoice in the list. */
export class InvoiceSummary {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** The internal reference, shown as INV-0001. It can skip a number; the statutory one is `number`. */
  @ApiProperty()
  code: number;

  /**
   * The statutory invoice number, `FA/26-27/0001` (D-097): consecutive per financial year, no gap,
   * kept by a void invoice and never reused. What the PDF, the list and search show.
   */
  @ApiProperty()
  number: string;

  @ApiProperty({ type: InvoiceClient })
  client: InvoiceClient;

  /** Business date, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  invoiceDate: string;

  /** Business date, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  dueDate: string;

  /** Sum of the lines' fees, integer paise, before GST. */
  @ApiProperty()
  subtotalPaise: number;

  /** The part of the subtotal that is a pure-agent reimbursement, outside GST value (T-1200, D-1135); GST is on the rest. */
  @ApiProperty()
  exemptPaise: number;

  @ApiProperty()
  cgstPaise: number;

  @ApiProperty()
  sgstPaise: number;

  @ApiProperty()
  igstPaise: number;

  /** Subtotal plus GST, integer paise. */
  @ApiProperty()
  totalPaise: number;

  /** Settled by live payments, integer paise: cash received plus the TDS the client withheld. */
  @ApiProperty()
  settledPaise: number;

  /** What the client still owes, integer paise: the total less `settledPaise`; 0 for a void invoice. */
  @ApiProperty()
  outstandingPaise: number;

  @ApiProperty({ enum: INVOICE_STATUSES })
  status: InvoiceStatus;

  /** `PLACEMENT` (joinings and selections) or `STAFFING` (one month of payroll staffing, D-348). */
  @ApiProperty({ enum: INVOICE_KINDS })
  kind: InvoiceKind;

  /** Staffing only: the first day of the month billed, `YYYY-MM-01`. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  billingMonth: string | null;

  /** Staffing only: a supplementary invoice bills only amounts approved after the month was invoiced (T-1203, D-1143). */
  @ApiProperty()
  supplementary: boolean;

  /** Staffing, one invoice per site only: the site this invoice bills (T-910, D-405). Null on the one invoice for every site. */
  @ApiProperty({ type: String, nullable: true })
  site: string | null;

  /** The site's cost centre when this invoice was raised; null when none was set. */
  @ApiProperty({ type: String, nullable: true })
  costCentre: string | null;

  /** How the invoice was taxed (D-1115): STANDARD, or a treatment that charges no GST. */
  @ApiProperty({ enum: SITE_TAX_TREATMENTS })
  taxTreatment: SiteTaxTreatment;

  /** Why no GST is charged, as printed on the PDF; null when STANDARD. */
  @ApiProperty({ type: String, nullable: true })
  taxStatement: string | null;

  /** Void, paid, overdue, part paid or open, worked out by the API. */
  @ApiProperty({ enum: INVOICE_STANDINGS })
  standing: InvoiceStanding;

  @ApiProperty()
  lineCount: number;

  @ApiProperty({ type: InvoiceFirstLine, nullable: true })
  firstLine: InvoiceFirstLine | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

/** One billed joining or selection, with the fee copied when the invoice was raised. */
export class InvoiceLineResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** The billed joining; null on a line billed per selection (D-052). Exactly one of `joiningId` and `submissionId` is set. */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  joiningId: string | null;

  /** The billed selection; null on a line billed per joining. */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  submissionId: string | null;

  @ApiProperty()
  candidateName: string;

  @ApiProperty()
  requirementTitle: string;

  /** Business date, `YYYY-MM-DD`. Null on a line billed per selection. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  joiningDate: string | null;

  /** The India day the candidate was selected, `YYYY-MM-DD`. Null on a line billed per joining. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  selectedOn: string | null;

  /** Integer paise. Negative on an adjustment line. */
  @ApiProperty()
  feePaise: number;

  /** Staffing only (D-348): what the line is; null on a placement line. `candidateName` is then the site and `requirementTitle` what is charged. */
  @ApiProperty({ enum: INVOICE_LINE_KINDS, nullable: true })
  lineKind: InvoiceLineKind | null;

  /** Staffing only: the cost-sheet site the line comes from; null on an adjustment and on a retainer's line. */
  @ApiProperty({ type: String, nullable: true })
  site: string | null;

  /** Staffing only: people at that site. */
  @ApiProperty({ type: Number, nullable: true })
  headcount: number | null;

  /** An overtime, incentive or reimbursement line (T-906, D-388): what it cost before markup. Null on every other line. */
  @ApiProperty({ type: Number, nullable: true })
  costPaise: number | null;

  /** The same line's markup in basis points, 0 when billed at cost. Null on every other line. */
  @ApiProperty({ type: Number, nullable: true })
  markupBasisPoints: number | null;

  /** The HSN/SAC code on this line (T-1908, D-1740); null on a line of an invoice raised before it that had none. */
  @ApiProperty({ type: String, nullable: true })
  sacCode: string | null;

  /** A pure-agent reimbursement line (T-1200, D-1135): billed at cost and outside GST value. False on every other line. */
  @ApiProperty()
  pureAgent: boolean;

  /**
   * Set when the raiser confirmed billing this replacement although the placement it replaces was already billed (T-2506):
   * who that was and on which invoice. Null on every other line.
   */
  @ApiProperty({ type: ReplacementBillingResponse, nullable: true })
  replacementBilling: ReplacementBillingResponse | null;
}

/** Why and by whom an invoice was voided. */
export class InvoiceVoidResponse {
  @ApiProperty()
  reason: string;

  @ApiProperty({ type: PersonSummary })
  voidedBy: PersonSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  voidedAt: string;
}

/** One soft eligibility failure the Owner billed past (T-855, D-241). */
export class InvoiceOverriddenFailure {
  @ApiProperty()
  code: string;

  @ApiProperty()
  message: string;
}

/** Why and by whom an invoice was raised past soft eligibility failures (T-855, D-241). */
export class InvoiceEligibilityOverrideResponse {
  @ApiProperty()
  reason: string;

  @ApiProperty({ type: PersonSummary })
  overriddenBy: PersonSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  overriddenAt: string;

  @ApiProperty({ type: [InvoiceOverriddenFailure] })
  failures: InvoiceOverriddenFailure[];
}

/**
 * The statutory details copied onto an invoice when it was raised (T-518, D-098). Every value is null on an
 * invoice raised before T-518, whose PDF prints without those lines.
 */
export class InvoiceStatutoryResponse {
  /** First Attempt's legal name. */
  @ApiProperty({ type: String, nullable: true })
  companyName: string | null;

  /** First Attempt's registered address. */
  @ApiProperty({ type: String, nullable: true })
  companyAddress: string | null;

  /** First Attempt's PAN, characters 3 to 12 of its GSTIN. */
  @ApiProperty({ type: String, nullable: true })
  companyPan: string | null;

  /** The client's billing address. */
  @ApiProperty({ type: String, nullable: true })
  clientAddress: string | null;

  /** The client's PAN, characters 3 to 12 of its GSTIN. */
  @ApiProperty({ type: String, nullable: true })
  clientPan: string | null;

  /** State name and code from the client GSTIN, "Karnataka (29)". */
  @ApiProperty({ type: String, nullable: true })
  placeOfSupply: string | null;

  /** HSN/SAC code of the service. */
  @ApiProperty({ type: String, nullable: true })
  sacCode: string | null;

  /** The total in words, Indian grouping. */
  @ApiProperty({ type: String, nullable: true })
  totalInWords: string | null;

  /** Bank account holder to pay. */
  @ApiProperty({ type: String, nullable: true })
  bankHolder: string | null;

  /** Bank name. */
  @ApiProperty({ type: String, nullable: true })
  bankName: string | null;

  /** Bank branch. */
  @ApiProperty({ type: String, nullable: true })
  bankBranch: string | null;

  /** Bank account number. */
  @ApiProperty({ type: String, nullable: true })
  bankAccountNumber: string | null;

  /** Bank IFSC. */
  @ApiProperty({ type: String, nullable: true })
  bankIfsc: string | null;

  /** Declaration and terms for the footer. */
  @ApiProperty({ type: String, nullable: true })
  terms: string | null;

  /** Authorised signatory. */
  @ApiProperty({ type: String, nullable: true })
  signatoryName: string | null;

  /** Authorised signatory's designation. */
  @ApiProperty({ type: String, nullable: true })
  signatoryTitle: string | null;
}

/** One invoice with its lines: the body of every invoice route except the list. */
export class InvoiceResponse extends InvoiceSummary {
  /** Cash received over the live payments, integer paise. */
  @ApiProperty()
  receivedPaise: number;

  /** TDS the client withheld over the live payments, integer paise. */
  @ApiProperty()
  tdsPaise: number;

  /** Unpaid debit notes on this invoice (D-972), integer paise: owed on top of `outstandingPaise`; 0 on a void invoice. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  debitOwedPaise: number;

  /** The client's GSTIN when the invoice was raised. */
  @ApiProperty()
  clientGstin: string;

  /** First Attempt's GSTIN when the invoice was raised. */
  @ApiProperty()
  companyGstin: string;

  /** True when the client is in another state, so all the tax is IGST. */
  @ApiProperty()
  interState: boolean;

  @ApiProperty()
  gstRatePercent: number;

  @ApiProperty({ type: String, nullable: true })
  notes: string | null;

  /** Staffing only: the fee revision the month was priced on; null before a dated revision exists. */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  feeRevisionId: string | null;

  /** Staffing only: the terms and figures it was priced on. */
  @ApiProperty({ type: StaffingBasisResponse, nullable: true })
  staffingBasis: StaffingBasisResponse | null;

  @ApiProperty({ type: InvoiceStatutoryResponse })
  statutory: InvoiceStatutoryResponse;

  @ApiProperty({ type: PersonSummary })
  createdBy: PersonSummary;

  /** At most 100, oldest joining first. */
  @ApiProperty({ type: [InvoiceLineResponse] })
  lines: InvoiceLineResponse[];

  @ApiProperty({ type: InvoiceVoidResponse, nullable: true })
  voided: InvoiceVoidResponse | null;

  /** Set when the Owner raised it past soft eligibility failures; null otherwise. */
  @ApiProperty({ type: InvoiceEligibilityOverrideResponse, nullable: true })
  eligibilityOverride: InvoiceEligibilityOverrideResponse | null;
}

export class InvoicePage implements Page<InvoiceSummary> {
  @ApiProperty({ type: [InvoiceSummary] })
  items: InvoiceSummary[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** Sum of `totalPaise` over every issued invoice matching the filters (void ones left out), not just this page. */
  @ApiProperty()
  invoicedPaise: number;

  /** Sum of `outstandingPaise` over the same invoices. */
  @ApiProperty()
  outstandingPaise: number;
}
