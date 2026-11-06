import {
  INVOICE_LINE_KINDS,
  STAFFING_EXTRA_KINDS,
  STAFFING_EXTRA_TREATMENTS,
  type InvoiceLineKind,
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

  @ApiProperty()
  billedPaise: number;

  @ApiProperty()
  included: boolean;
}

/** The live staffing invoice that already covers the month. */
export class StaffingExistingInvoice {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  number: string;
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

  @ApiProperty()
  subtotalPaise: number;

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

  /** Set when the month already has a live staffing invoice: the raise would be refused (409). */
  @ApiProperty({ type: StaffingExistingInvoice, nullable: true })
  existingInvoice: StaffingExistingInvoice | null;
}
