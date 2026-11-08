import {
  INVOICE_LINE_KINDS,
  MINIMUM_EXCEPTION_KINDS,
  SITE_BILLING_MODES,
  SITE_TAX_TREATMENTS,
  STAFFING_EXTRA_KINDS,
  STAFFING_EXTRA_TREATMENTS,
  type InvoiceLineKind,
  type MinimumExceptionKind,
  type SiteBillingMode,
  type SiteTaxTreatment,
  type StaffingExtraKind,
  type StaffingExtraTreatment,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { InvoiceClient, StaffingBasisResponse } from './invoice.response.js';

/** One line the invoice would have, in print order. */
export class StaffingPreviewLine {
  @ApiProperty({ enum: INVOICE_LINE_KINDS })
  lineKind: InvoiceLineKind;

  /** The site, `Adjustment`, or `Staffing services` for a retainer. */
  @ApiProperty()
  title: string;

  @ApiProperty()
  description: string;

  @ApiProperty({ type: String, nullable: true })
  site: string | null;

  @ApiProperty({ type: Number, nullable: true })
  headcount: number | null;

  /** Integer paise; negative on an adjustment. */
  @ApiProperty()
  amountPaise: number;

  /** An overtime, incentive or reimbursement line: what it cost, before markup. Absent on other lines. */
  @ApiPropertyOptional()
  costPaise?: number;

  /** An overtime, incentive or reimbursement line: the markup, basis points; 0 = at cost. Absent on other lines. */
  @ApiPropertyOptional()
  markupBasisPoints?: number;

  /** A pure-agent reimbursement line (T-1200, D-1135): outside GST value. Absent on other lines. */
  @ApiPropertyOptional()
  pureAgent?: boolean;
}

/** A credit or debit note of the client that can be carried onto this invoice, and whether this preview carries it (T-1073). */
export class StaffingPreviewNote {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  number: string;

  @ApiProperty({ enum: ['CREDIT', 'DEBIT'] })
  kind: 'CREDIT' | 'DEBIT';

  /** The statutory number of the invoice the note is against. */
  @ApiProperty()
  invoiceNumber: string;

  /** Taxable paise it puts on this invoice: negative for a credit note, positive for a debit note. */
  @ApiProperty()
  amountPaise: number;

  @ApiProperty()
  included: boolean;
}

/** An approved amount the month could bill, and whether this preview includes it. */
export class StaffingPreviewExtra {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: STAFFING_EXTRA_KINDS })
  kind: StaffingExtraKind;

  @ApiProperty()
  description: string;

  @ApiProperty({ type: String, nullable: true })
  employeeName: string | null;

  @ApiProperty()
  costPaise: number;

  @ApiProperty({ enum: STAFFING_EXTRA_TREATMENTS })
  treatment: StaffingExtraTreatment;

  @ApiProperty({ type: Number, nullable: true })
  markupBasisPoints: number | null;

  /** Billed at cost as a pure agent, outside GST value (T-1200, D-1135). */
  @ApiProperty()
  pureAgent: boolean;

  @ApiProperty()
  billedPaise: number;

  @ApiProperty()
  included: boolean;
}

/** The live staffing invoice that already covers the month (or, for a split month, the site). */
export class StaffingExistingInvoice {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  number: string;
}

/** The site an invoice bills and what it carries, for a client billed one invoice per site (T-910, D-405). */
export class StaffingSiteBilling {
  @ApiProperty()
  site: string;

  @ApiProperty({ type: String, nullable: true })
  costCentre: string | null;

  /** The GSTIN the tax place follows: the site's own, else the client's. */
  @ApiProperty()
  gstin: string;

  /** How the site is taxed (D-1115). Anything but STANDARD charges no GST. */
  @ApiProperty({ enum: SITE_TAX_TREATMENTS })
  taxTreatment: SiteTaxTreatment;

  /** The wording the PDF prints for the treatment; null for STANDARD. */
  @ApiProperty({ type: String, nullable: true })
  taxStatement: string | null;

  /** Sites of the month with nobody billed yet besides this one. Above 0, the client's minimum waits (D-406). */
  @ApiProperty()
  sitesLeft: number;
}

/** One site of the month, for choosing which to invoice. */
export class StaffingSiteRow {
  @ApiProperty()
  site: string;

  /** People with a client-approved timesheet and a payslip. */
  @ApiProperty()
  headcount: number;

  /** People deployed there left out for a missing approval or payslip. */
  @ApiProperty()
  excludedHeadcount: number;

  @ApiProperty({ type: String, nullable: true })
  costCentre: string | null;

  @ApiProperty({ type: String, nullable: true })
  gstin: string | null;

  /** The live invoice that bills this site: its own, or the one for every site. */
  @ApiProperty({ type: StaffingExistingInvoice, nullable: true })
  invoice: StaffingExistingInvoice | null;
}

/** `GET /invoices/staffing/sites` (T-910). */
export class StaffingSites {
  @ApiProperty({ enum: SITE_BILLING_MODES })
  mode: SiteBillingMode;

  @ApiProperty({ type: [StaffingSiteRow] })
  sites: StaffingSiteRow[];

  /** The live invoice for every site, when the month has one. */
  @ApiProperty({ type: StaffingExistingInvoice, nullable: true })
  consolidatedInvoice: StaffingExistingInvoice | null;
}

/** The month's minimum billing exception that applied to the preview (T-1153, D-630). */
export class StaffingMinimumException {
  @ApiProperty({ enum: MINIMUM_EXCEPTION_KINDS })
  kind: MinimumExceptionKind;

  /** The Owner's reason, as recorded with the exception. */
  @ApiProperty()
  reason: string;
}

/** What `POST /invoices/staffing` would raise, with nothing written (D-348). */
export class StaffingInvoicePreview {
  @ApiProperty({ type: InvoiceClient })
  client: InvoiceClient;

  /** `YYYY-MM-01`. */
  @ApiProperty({ type: String, format: 'date' })
  billingMonth: string;

  @ApiProperty({ type: String, format: 'date' })
  invoiceDate: string;

  @ApiProperty({ type: String, format: 'date' })
  dueDate: string;

  @ApiProperty({ type: StaffingBasisResponse })
  basis: StaffingBasisResponse;

  @ApiProperty({ type: [StaffingPreviewLine] })
  lines: StaffingPreviewLine[];

  /** Every client-approved, unbilled overtime, incentive and reimbursement of the month, ticked or not (T-906). */
  @ApiProperty({ type: [StaffingPreviewExtra] })
  availableExtras: StaffingPreviewExtra[];

  /** Credit and debit notes of the client waiting to be carried, ticked or not (T-1073, D-1160). */
  @ApiProperty({ type: [StaffingPreviewNote] })
  availableNotes: StaffingPreviewNote[];

  @ApiProperty()
  subtotalPaise: number;

  /** The part of the subtotal outside GST value, pure-agent reimbursements (T-1200, D-1135). */
  @ApiProperty()
  exemptPaise: number;

  @ApiProperty()
  gstRatePercent: number;

  @ApiProperty()
  interState: boolean;

  @ApiProperty()
  cgstPaise: number;

  @ApiProperty()
  sgstPaise: number;

  @ApiProperty()
  igstPaise: number;

  @ApiProperty()
  totalPaise: number;

  /** Set when fee terms changed inside the month: the whole month is still priced on the first day's terms (D-349). */
  @ApiProperty({ type: String, nullable: true })
  warning: string | null;

  /** The month's minimum billing exception that applied (waived or replaced figures), or null when the standing minimum, if any, applied (T-1153). */
  @ApiProperty({ type: StaffingMinimumException, nullable: true })
  minimumException: StaffingMinimumException | null;

  /** The site and its details, when the client is billed one invoice per site; null for the one invoice for every site. */
  @ApiProperty({ type: StaffingSiteBilling, nullable: true })
  siteBilling: StaffingSiteBilling | null;

  /** Set when the month already has a live staffing invoice: the raise would be refused (409). */
  @ApiProperty({ type: StaffingExistingInvoice, nullable: true })
  existingInvoice: StaffingExistingInvoice | null;
}
