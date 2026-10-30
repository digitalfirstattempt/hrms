import {
  INVOICE_STANDINGS,
  INVOICE_STATUSES,
  type InvoiceStanding,
  type InvoiceStatus,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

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

  /** Integer paise. */
  @ApiProperty()
  feePaise: number;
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

/** One invoice with its lines: the body of every invoice route except the list. */
export class InvoiceResponse extends InvoiceSummary {
  /** Cash received over the live payments, integer paise. */
  @ApiProperty()
  receivedPaise: number;

  /** TDS the client withheld over the live payments, integer paise. */
  @ApiProperty()
  tdsPaise: number;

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

  @ApiProperty({ type: PersonSummary })
  createdBy: PersonSummary;

  /** At most 100, oldest joining first. */
  @ApiProperty({ type: [InvoiceLineResponse] })
  lines: InvoiceLineResponse[];

  @ApiProperty({ type: InvoiceVoidResponse, nullable: true })
  voided: InvoiceVoidResponse | null;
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
