import {
  INVOICE_EMAIL_KINDS,
  INVOICE_EMAIL_STATUSES,
  type InvoiceEmailKind,
  type InvoiceEmailStatus,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

/** One attempt to mail an invoice, and the body of `POST /invoices/:id/email`. */
export class InvoiceEmailResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  invoiceId: string;

  @ApiProperty({ enum: INVOICE_EMAIL_KINDS })
  kind: InvoiceEmailKind;

  /** The address the mail went to. */
  @ApiProperty()
  toEmail: string;

  @ApiProperty()
  subject: string;

  /** `SENT` = the mail relay accepted it; it does not say the client received it. */
  @ApiProperty({ enum: INVOICE_EMAIL_STATUSES })
  status: InvoiceEmailStatus;

  /** Why a failed attempt failed; null when it was sent. */
  @ApiProperty({ type: String, nullable: true })
  error: string | null;

  @ApiProperty({ type: PersonSummary })
  sentBy: PersonSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class InvoiceEmailPage implements Page<InvoiceEmailResponse> {
  @ApiProperty({ type: [InvoiceEmailResponse] })
  items: InvoiceEmailResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
