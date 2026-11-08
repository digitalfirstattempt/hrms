import {
  BILLING_DISPUTE_KINDS,
  BILLING_DISPUTE_OUTCOMES,
  BILLING_DISPUTE_REASONS,
  BILLING_DISPUTE_STATUSES,
  INVOICE_NOTE_KINDS,
  type BillingDisputeKind,
  type BillingDisputeOutcome,
  type BillingDisputeReason,
  type BillingDisputeStatus,
  type InvoiceNoteKind,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

export class BillingDisputePerson {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** A dispute with the invoice it is on and, once resolved, the note it raised (T-909, D-378, D-379). */
export class BillingDisputeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  invoiceId: string;

  /** The statutory invoice number. */
  @ApiProperty()
  number: string;

  @ApiProperty({ format: 'uuid' })
  clientId: string;

  @ApiProperty()
  clientName: string;

  /** What the invoice owes now (0 once paid, credited or void). */
  @ApiProperty({ type: 'integer', minimum: 0 })
  outstandingPaise: number;

  @ApiProperty({ enum: BILLING_DISPUTE_KINDS })
  kind: BillingDisputeKind;

  @ApiProperty({ enum: BILLING_DISPUTE_REASONS })
  reason: BillingDisputeReason;

  /** Taxable value contested, integer paise. */
  @ApiProperty({ type: 'integer', minimum: 1 })
  amountPaise: number;

  @ApiProperty()
  description: string;

  @ApiProperty({ enum: BILLING_DISPUTE_STATUSES })
  status: BillingDisputeStatus;

  @ApiProperty({ type: BillingDisputePerson })
  raisedBy: BillingDisputePerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  /** The resolution put forward; kept after a decline so the next proposal can be compared. Null until one is made. */
  @ApiProperty({ enum: BILLING_DISPUTE_OUTCOMES, nullable: true })
  proposedOutcome: BillingDisputeOutcome | null;

  /** Taxable paise the note will carry; null for no change. */
  @ApiProperty({ type: 'integer', nullable: true })
  proposedAmountPaise: number | null;

  @ApiProperty({ type: String, nullable: true })
  proposedNote: string | null;

  @ApiProperty({ type: BillingDisputePerson, nullable: true })
  proposedBy: BillingDisputePerson | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  proposedAt: string | null;

  /** Set with `decidedBy` and `decidedAt` once approved. An approval may have no note. */
  @ApiProperty({ type: String, nullable: true })
  decisionNote: string | null;

  @ApiProperty({ type: BillingDisputePerson, nullable: true })
  decidedBy: BillingDisputePerson | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  decidedAt: string | null;

  /** The credit or debit note a resolved dispute raised, with its taxable value and total. */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  noteId: string | null;

  @ApiProperty({ type: String, nullable: true })
  noteNumber: string | null;

  @ApiProperty({ enum: INVOICE_NOTE_KINDS, nullable: true })
  noteKind: InvoiceNoteKind | null;

  @ApiProperty({ type: 'integer', nullable: true })
  noteSubtotalPaise: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  noteTotalPaise: number | null;
}

/** One step of a dispute's approval trail. */
export class BillingDisputeChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: BILLING_DISPUTE_STATUSES, nullable: true })
  fromStatus: BillingDisputeStatus | null;

  @ApiProperty({ enum: BILLING_DISPUTE_STATUSES })
  toStatus: BillingDisputeStatus;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: BillingDisputePerson })
  changedBy: BillingDisputePerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

/** A file on a dispute (T-1172, D-951); its bytes come from `GET /billing-disputes/:id/attachments/:attachmentId`. */
export class BillingDisputeAttachmentResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  fileName: string;

  @ApiProperty()
  mimeType: string;

  @ApiProperty({ type: 'integer' })
  sizeBytes: number;

  @ApiProperty({ type: BillingDisputePerson })
  uploadedBy: BillingDisputePerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class BillingDisputeDetailResponse extends BillingDisputeResponse {
  /** Oldest first. */
  @ApiProperty({ type: [BillingDisputeChangeResponse] })
  trail: BillingDisputeChangeResponse[];

  /** Oldest first. */
  @ApiProperty({ type: [BillingDisputeAttachmentResponse] })
  attachments: BillingDisputeAttachmentResponse[];
}

export class BillingDisputePage implements Page<BillingDisputeResponse> {
  @ApiProperty({ type: [BillingDisputeResponse] })
  items: BillingDisputeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /**
   * Reconciliation over every dispute matching the client, search and invoice (the status and kind are ignored).
   * Contested, credited, debited and upheld are taxable paise, so they compare like with like.
   */
  @ApiProperty({ type: 'integer', minimum: 0 })
  openCount: number;

  /** Contested paise of every dispute that was not withdrawn, whatever came of it (T-1170). */
  @ApiProperty({ type: 'integer', minimum: 0 })
  contestedPaise: number;

  /** Contested paise of disputes still open or waiting for approval. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  openPaise: number;

  @ApiProperty({ type: 'integer', minimum: 0 })
  pendingApprovalCount: number;

  /** Taxable value of the credit notes resolved disputes raised. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  creditedPaise: number;

  /** Taxable value of the debit notes resolved disputes raised. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  debitedPaise: number;

  /** Contested paise of disputes upheld with no change to the invoice. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  upheldPaise: number;
}
