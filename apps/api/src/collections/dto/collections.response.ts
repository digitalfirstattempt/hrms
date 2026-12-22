import {
  COLLECTION_ESCALATION_STATUSES,
  COMMITMENT_STATUSES,
  INVOICE_STANDINGS,
  type InvoiceStanding,
  type CollectionEscalationStatus,
  type CommitmentStatus,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

export class CollectionPerson {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** A client's promise to pay (T-861, D-177). */
export class CommitmentResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  invoiceId: string;

  @ApiProperty({ type: 'integer', minimum: 1 })
  amountPaise: number;

  /** `YYYY-MM-DD`. */
  @ApiProperty()
  promisedOn: string;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ enum: COMMITMENT_STATUSES })
  status: CommitmentStatus;

  /** True while OPEN and the promised day has passed (India): the client has not paid by the day they gave. */
  @ApiProperty()
  missed: boolean;

  @ApiProperty({ type: CollectionPerson })
  createdBy: CollectionPerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  /** Why it was closed; set with `closedBy` and `closedAt` once the status is not OPEN, else null. */
  @ApiProperty({ type: String, nullable: true })
  closeNote: string | null;

  @ApiProperty({ type: CollectionPerson, nullable: true })
  closedBy: CollectionPerson | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  closedAt: string | null;
}

export class CommitmentPage implements Page<CommitmentResponse> {
  @ApiProperty({ type: [CommitmentResponse] })
  items: CommitmentResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** An overdue invoice handed to the Owner and the client's Manager (T-861, D-178). */
export class CollectionEscalationResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  invoiceId: string;

  @ApiProperty({ enum: COLLECTION_ESCALATION_STATUSES })
  status: CollectionEscalationStatus;

  @ApiProperty()
  note: string;

  @ApiProperty({ type: CollectionPerson })
  raisedBy: CollectionPerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, nullable: true })
  resolutionNote: string | null;

  @ApiProperty({ type: CollectionPerson, nullable: true })
  resolvedBy: CollectionPerson | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  resolvedAt: string | null;
}

export class CollectionEscalationPage implements Page<CollectionEscalationResponse> {
  @ApiProperty({ type: [CollectionEscalationResponse] })
  items: CollectionEscalationResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** What the open commitment on a row of the list says. */
export class OpenCommitment {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: 'integer', minimum: 1 })
  amountPaise: number;

  /** `YYYY-MM-DD`. */
  @ApiProperty()
  promisedOn: string;

  @ApiProperty()
  missed: boolean;
}

export class OpenEscalation {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

/** Reminder emails sent for the invoice (`invoice_emails` rows, kind REMINDER, status SENT). */
export class ReminderSummary {
  @ApiProperty({ type: 'integer', minimum: 0 })
  count: number;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastAt: string | null;
}

/** One overdue invoice on the follow-up list (T-861, D-179). */
export class CollectionRow {
  @ApiProperty({ format: 'uuid' })
  invoiceId: string;

  /** The statutory number, `FA/26-27/0001`. */
  @ApiProperty()
  number: string;

  @ApiProperty({ format: 'uuid' })
  clientId: string;

  @ApiProperty()
  clientName: string;

  /** `YYYY-MM-DD`. */
  @ApiProperty()
  dueDate: string;

  /** The invoice's standing now. Not OVERDUE only for an invoice paid or voided with a follow-up still open (D-177). */
  @ApiProperty({ enum: INVOICE_STANDINGS })
  standing: InvoiceStanding;

  /** Whole India days since the due date; 0 when the invoice is not overdue. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  daysOverdue: number;

  @ApiProperty({ type: 'integer' })
  totalPaise: number;

  /** What the invoice still owes: total less cash and TDS settled; 0 when paid or void. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  outstandingPaise: number;

  /** Unpaid debit notes on this invoice (D-972): owed on top of `outstandingPaise`, 0 on a void invoice. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  debitOwedPaise: number;

  @ApiProperty({ type: ReminderSummary })
  reminders: ReminderSummary;

  @ApiProperty({ type: OpenCommitment, nullable: true })
  commitment: OpenCommitment | null;

  /** True while the invoice has a live billing dispute (OPEN or waiting for approval): reminders and escalations are paused (T-1174, D-935). */
  @ApiProperty()
  disputed: boolean;

  @ApiProperty({ type: OpenEscalation, nullable: true })
  escalation: OpenEscalation | null;
}

export class CollectionPage implements Page<CollectionRow> {
  @ApiProperty({ type: [CollectionRow] })
  items: CollectionRow[];

  /** Invoices on the list matching the filters, the focus included: the overdue ones plus any paid or void one with an open commitment or escalation. */
  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** Over every overdue invoice matching client and search (the focus is ignored): how many, and what they owe, unpaid debit notes included (D-972). A paid or void invoice with an open follow-up is not counted here. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  overdueCount: number;

  @ApiProperty({ type: 'integer', minimum: 0 })
  overduePaise: number;

  /** The unpaid debit notes in `overduePaise` (D-972), so the card can say "incl. debit note" (T-2508). */
  @ApiProperty({ type: 'integer', minimum: 0 })
  overdueDebitOwedPaise: number;

  /** Listed invoices (overdue or not) with an open commitment whose day has passed. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  missedCount: number;

  /** Listed invoices (overdue or not) with an open escalation. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  escalatedCount: number;
}
