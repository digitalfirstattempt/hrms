import {
  BILLING_DISPUTE_KINDS,
  BILLING_DISPUTE_REASONS,
  BILLING_DISPUTE_STATUSES,
  INVOICE_NOTE_EXCESS_MODES,
  INVOICE_NOTE_KINDS,
  INVOICE_NOTE_REASONS,
  INVOICE_STATUSES,
  type BillingDisputeKind,
  type BillingDisputeReason,
  type BillingDisputeStatus,
  type InvoiceNoteExcessMode,
  type InvoiceNoteKind,
  type InvoiceNoteReason,
  type InvoiceStatus,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** One dispute on the invoice, with the note it raised once resolved. */
export class ReconciliationDispute {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: BILLING_DISPUTE_KINDS })
  kind: BillingDisputeKind;

  @ApiProperty({ enum: BILLING_DISPUTE_REASONS })
  reason: BillingDisputeReason;

  /** Taxable value contested. */
  @ApiProperty({ type: 'integer', minimum: 1 })
  amountPaise: number;

  @ApiProperty()
  description: string;

  @ApiProperty({ enum: BILLING_DISPUTE_STATUSES })
  status: BillingDisputeStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, nullable: true })
  noteNumber: string | null;
}

/** A credit or debit note on the invoice. `disputeId` is set when a dispute raised it, null for a note raised on its own. */
export class ReconciliationNote {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  number: string;

  @ApiProperty({ enum: INVOICE_NOTE_KINDS })
  kind: InvoiceNoteKind;

  @ApiProperty({ enum: INVOICE_NOTE_REASONS })
  reason: InvoiceNoteReason;

  /** Business date, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  noteDate: string;

  @ApiProperty({ type: 'integer', minimum: 1 })
  subtotalPaise: number;

  @ApiProperty({ type: 'integer', minimum: 1 })
  totalPaise: number;

  /** The part of a credit note above what the invoice owed (D-981); 0 when it fits, and on a debit note. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  excessPaise: number;

  /** What was done with `excessPaise`: held as the client's credit or refunded; null when there is none. */
  @ApiProperty({ enum: INVOICE_NOTE_EXCESS_MODES, nullable: true })
  excessMode: InvoiceNoteExcessMode | null;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  disputeId: string | null;

  /** When the client paid a debit note; null while unpaid and on a credit note (D-881). */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  paidAt: string | null;

  /** The later invoice that carries this note and collects it (D-1160); null when none does. */
  @ApiProperty({ type: String, nullable: true })
  carriedOnNumber: string | null;

  /** The candidate a replacement credit note is for (T-2524); null when it names none. */
  @ApiProperty({ type: String, nullable: true })
  candidateName: string | null;
}

/**
 * One invoice's reconciliation (T-1171, D-590). Two groups of figures in integer paise:
 * the owed bridge (gross, `billed - credited - paid - voided = owed`) and the dispute figures (taxable, the same
 * `disputeTotals` as the Disputes tab, the report and the export).
 */
export class InvoiceReconciliationResponse {
  @ApiProperty({ format: 'uuid' })
  invoiceId: string;

  @ApiProperty()
  number: string;

  @ApiProperty({ enum: INVOICE_STATUSES })
  status: InvoiceStatus;

  /** The invoice total, GST included. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  billedPaise: number;

  /** What credit notes settled on the invoice, GST included: any excess held or refunded is left out. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  creditedPaise: number;

  /** Credit notes above what the invoice owed, held as the client's credit (D-981, T-2508). Not part of `creditedPaise`. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  creditHeldPaise: number;

  /** The same excess paid back to the client. Not part of `creditedPaise`. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  creditRefundedPaise: number;

  /** Payments, TDS withheld, write-offs and deposit offsets. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  paidPaise: number;

  /** What a void invoice no longer asks for; 0 on an issued one. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  voidedPaise: number;

  /** What the invoice still owes, debit notes excluded (they are billed on their own, see `debitNotesPaise`); equals `outstandingPaise` of `GET /invoices/:id`. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  owedPaise: number;

  /** Total of every debit note on the invoice. A debit note is billed on its own and is not part of `owedPaise`. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  debitNotesPaise: number;

  /** What the client still owes on debit notes: debit notes not marked paid (D-881). Not part of `owedPaise`. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  debitOwedPaise: number;

  /** Disputes that count (every one but withdrawn). */
  @ApiProperty({ type: 'integer', minimum: 0 })
  disputeCount: number;

  /** Taxable paise contested, whatever came of it. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  contestedPaise: number;

  @ApiProperty({ type: 'integer', minimum: 0 })
  openCount: number;

  @ApiProperty({ type: 'integer', minimum: 0 })
  openPaise: number;

  @ApiProperty({ type: 'integer', minimum: 0 })
  pendingApprovalCount: number;

  /** Taxable value of the credit notes disputes raised. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  disputeCreditedPaise: number;

  /** Taxable value of the debit notes disputes raised. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  disputeDebitedPaise: number;

  /** Taxable paise contested in upheld disputes. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  upheldPaise: number;

  /** The latest disputes first, withdrawn ones included (marked by status). */
  @ApiProperty({ type: [ReconciliationDispute] })
  disputes: ReconciliationDispute[];

  @ApiProperty({ type: 'integer', minimum: 0 })
  disputesTotal: number;

  /** Every credit and debit note, latest first. */
  @ApiProperty({ type: [ReconciliationNote] })
  notes: ReconciliationNote[];

  @ApiProperty({ type: 'integer', minimum: 0 })
  notesTotal: number;
}
