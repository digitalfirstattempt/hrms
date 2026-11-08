import {
  INVOICE_DRAFT_STATUSES,
  type InvoiceDraftStatus,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { StaffingAdjustmentDto } from '../../invoices/dto/staffing-invoice.dto.js';

export class InvoiceDraftPerson {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** The invoice a draft became. */
export class InvoiceDraftInvoice {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** The statutory invoice number. */
  @ApiProperty()
  number: string;
}

/** An invoice draft (T-856, D-252). */
export class InvoiceDraftResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** The internal reference, shown as DRAFT-0001. */
  @ApiProperty()
  code: number;

  @ApiProperty({ format: 'uuid' })
  clientId: string;

  @ApiProperty()
  clientName: string;

  @ApiProperty({ type: [String], format: 'uuid' })
  joiningIds: string[];

  @ApiProperty({ type: [String], format: 'uuid' })
  submissionIds: string[];

  /** How many candidates the invoice will bill (0 for a staffing draft, which bills a month). */
  @ApiProperty({ type: 'integer', minimum: 0 })
  lineCount: number;

  /** PLACEMENT bills candidates, STAFFING a client's month (T-1070, D-1134). */
  @ApiProperty({ enum: ['PLACEMENT', 'STAFFING'] })
  kind: 'PLACEMENT' | 'STAFFING';

  /** A staffing draft's month, YYYY-MM. */
  @ApiProperty({ type: String, nullable: true })
  billingMonth: string | null;

  @ApiProperty({ type: String, nullable: true })
  site: string | null;

  @ApiProperty({ type: [StaffingAdjustmentDto] })
  adjustments: StaffingAdjustmentDto[];

  @ApiProperty({ type: [String], format: 'uuid' })
  extraIds: string[];

  @ApiProperty({ type: String, format: 'date', nullable: true })
  invoiceDate: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  dueDate: string | null;

  @ApiProperty({ type: String, nullable: true })
  notes: string | null;

  @ApiProperty({ enum: INVOICE_DRAFT_STATUSES })
  status: InvoiceDraftStatus;

  @ApiProperty({ type: InvoiceDraftPerson })
  createdBy: InvoiceDraftPerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  /** Who submitted the request that is waiting or was decided last, and when. */
  @ApiProperty({ type: InvoiceDraftPerson, nullable: true })
  submittedBy: InvoiceDraftPerson | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  submittedAt: string | null;

  /** The last decision: its note (a rejection's reason), who and when. Cleared by the next submit. */
  @ApiProperty({ type: String, nullable: true })
  decisionNote: string | null;

  @ApiProperty({ type: InvoiceDraftPerson, nullable: true })
  decidedBy: InvoiceDraftPerson | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  decidedAt: string | null;

  /** Set once the draft is ISSUED. */
  @ApiProperty({ type: InvoiceDraftInvoice, nullable: true })
  invoice: InvoiceDraftInvoice | null;
}

export class InvoiceDraftPage implements Page<InvoiceDraftResponse> {
  @ApiProperty({ type: [InvoiceDraftResponse] })
  items: InvoiceDraftResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** Over every draft matching client and search (the status is ignored): how many wait for a decision. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  pendingCount: number;
}

/** One step in a draft's trail. */
export class InvoiceDraftChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: INVOICE_DRAFT_STATUSES, nullable: true })
  fromStatus: InvoiceDraftStatus | null;

  @ApiProperty({ enum: INVOICE_DRAFT_STATUSES })
  toStatus: InvoiceDraftStatus;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: InvoiceDraftPerson })
  changedBy: InvoiceDraftPerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class InvoiceDraftChangePage implements Page<InvoiceDraftChangeResponse> {
  @ApiProperty({ type: [InvoiceDraftChangeResponse] })
  items: InvoiceDraftChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
