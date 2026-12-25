import {
  INVOICE_NOTE_EXCESS_MODES,
  INVOICE_NOTE_KINDS,
  INVOICE_NOTE_REASONS,
  type InvoiceNoteExcessMode,
  type InvoiceNoteKind,
  type InvoiceNoteReason,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

export class InvoiceNotePerson {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** A credit or debit note with the invoice it is against (T-858, D-285). */
/** The staffing invoice that carries a note (T-1073, D-1160). */
export class InvoiceNoteCarriedOn {
  @ApiProperty({ format: 'uuid' })
  invoiceId: string;

  @ApiProperty()
  number: string;
}

export class InvoiceNoteResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** The note's own number, `CN/26-27/0001`. */
  @ApiProperty()
  number: string;

  @ApiProperty({ enum: INVOICE_NOTE_KINDS })
  kind: InvoiceNoteKind;

  @ApiProperty({ enum: INVOICE_NOTE_REASONS })
  reason: InvoiceNoteReason;

  @ApiProperty({ format: 'uuid' })
  invoiceId: string;

  /** The statutory number of the invoice the note is against. */
  @ApiProperty()
  invoiceNumber: string;

  @ApiProperty({ format: 'uuid' })
  clientId: string;

  @ApiProperty()
  clientName: string;

  /** `YYYY-MM-DD`, the India day it was raised. */
  @ApiProperty({ example: '2026-11-04' })
  noteDate: string;

  @ApiProperty()
  description: string;

  /** Taxable value, integer paise. */
  @ApiProperty({ type: 'integer', minimum: 1 })
  subtotalPaise: number;

  /** The part of the amount that is a pure-agent reimbursement, outside GST value (T-1200, D-1135). */
  @ApiProperty({ type: 'integer', minimum: 0 })
  exemptPaise: number;

  @ApiProperty({ type: 'integer', minimum: 0 })
  gstRatePercent: number;

  @ApiProperty({ type: 'integer', minimum: 0 })
  cgstPaise: number;

  @ApiProperty({ type: 'integer', minimum: 0 })
  sgstPaise: number;

  @ApiProperty({ type: 'integer', minimum: 0 })
  igstPaise: number;

  @ApiProperty({ type: 'integer', minimum: 1 })
  totalPaise: number;

  /** The part of this credit above what the invoice owed, which did not settle on it (D-981); 0 when it all did. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  excessPaise: number;

  @ApiProperty({ enum: INVOICE_NOTE_EXCESS_MODES, nullable: true })
  excessMode: InvoiceNoteExcessMode | null;

  /** What the invoice owes now (0 once paid, credited or void). */
  @ApiProperty({ type: 'integer', minimum: 0 })
  outstandingPaise: number;

  @ApiProperty({ type: InvoiceNotePerson })
  createdBy: InvoiceNotePerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  /** When the client paid a debit note; null while unpaid and always null on a credit note (D-881). */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  paidAt: string | null;

  @ApiProperty({ type: InvoiceNotePerson, nullable: true })
  paidBy: InvoiceNotePerson | null;

  /** The live staffing invoice that carries this note onto its lines (T-1073, D-1160); null when it is not carried. */
  @ApiProperty({ type: InvoiceNoteCarriedOn, nullable: true })
  carriedOn: InvoiceNoteCarriedOn | null;

  /** The candidate a replacement credit note is for, as their invoice line names them (T-2524); null when it names none. */
  @ApiProperty({ type: String, nullable: true })
  candidateName: string | null;
}

/** A candidate on the invoice a replacement credit note could be for (T-2524): dropped, or with a replacement case. */
export class ReplacementLineResponse {
  /** The invoice line. Send it as `CreateInvoiceNoteDto.invoiceLineId`. */
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  candidateName: string;

  @ApiProperty()
  requirementTitle: string;

  /** The fee billed, before tax, integer paise. */
  @ApiProperty({ type: 'integer' })
  feePaise: number;
}

/** At most `MAX_INVOICE_LINES` of them, so not paged. */
export class ReplacementLinesResponse {
  @ApiProperty({ type: [ReplacementLineResponse] })
  items: ReplacementLineResponse[];
}

export class InvoiceNotePage implements Page<InvoiceNoteResponse> {
  @ApiProperty({ type: [InvoiceNoteResponse] })
  items: InvoiceNoteResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** Over every note matching the client, search and invoice (the kind and reason are ignored). */
  @ApiProperty({ type: 'integer', minimum: 0 })
  creditCount: number;

  @ApiProperty({ type: 'integer', minimum: 0 })
  creditPaise: number;

  @ApiProperty({ type: 'integer', minimum: 0 })
  debitCount: number;

  @ApiProperty({ type: 'integer', minimum: 0 })
  debitPaise: number;

  /** Debit notes the client has not paid yet, over the same search (the kind and reason are ignored). */
  @ApiProperty({ type: 'integer', minimum: 0 })
  debitUnpaidCount: number;

  @ApiProperty({ type: 'integer', minimum: 0 })
  debitUnpaidPaise: number;

  /** Client credit held over the same search: HELD excess on credit notes (D-981). */
  @ApiProperty({ type: 'integer', minimum: 0 })
  heldCreditPaise: number;
}
