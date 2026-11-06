import { INVOICE_LINE_KINDS, type InvoiceLineKind } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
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
