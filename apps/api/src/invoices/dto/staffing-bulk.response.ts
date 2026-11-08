import { ApiProperty } from '@nestjs/swagger';
import { StaffingExistingInvoice } from './staffing-invoice.response.js';

export const STAFFING_BULK_STATUSES = ['READY', 'PROBLEM', 'INVOICED'] as const;
export type StaffingBulkStatus = (typeof STAFFING_BULK_STATUSES)[number];

/** One invoice a bulk raise could write: a client, or one site of a client billed per site. */
export class StaffingBulkRow {
  /** `null` for the one invoice for every site. */
  @ApiProperty({ type: String, nullable: true })
  site: string | null;

  /** READY can be raised; PROBLEM names what stops it; INVOICED already has a live invoice. */
  @ApiProperty({ enum: STAFFING_BULK_STATUSES })
  status: StaffingBulkStatus;

  @ApiProperty({ type: String, nullable: true })
  problem: string | null;

  @ApiProperty({ type: Number, nullable: true })
  headcount: number | null;

  @ApiProperty({ type: Number, nullable: true })
  subtotalPaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  totalPaise: number | null;

  /** Fee terms changed inside the month (D-349), or null. */
  @ApiProperty({ type: String, nullable: true })
  warning: string | null;

  @ApiProperty({ type: StaffingExistingInvoice, nullable: true })
  invoice: StaffingExistingInvoice | null;
}

/** A client and what the month would raise for it. */
export class StaffingBulkClient {
  @ApiProperty({ format: 'uuid' })
  clientId: string;

  @ApiProperty()
  clientName: string;

  @ApiProperty({ type: [StaffingBulkRow] })
  rows: StaffingBulkRow[];
}

/** `GET /invoices/staffing/bulk`: `Page<StaffingBulkClient>`; `total` counts clients. */
export class StaffingBulkPage {
  @ApiProperty({ type: [StaffingBulkClient] })
  items: StaffingBulkClient[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** What happened to one ticked invoice. */
export class StaffingBulkResult {
  @ApiProperty({ format: 'uuid' })
  clientId: string;

  @ApiProperty({ type: String, nullable: true })
  clientName: string | null;

  @ApiProperty({ type: String, nullable: true })
  site: string | null;

  /** Set when raised. */
  @ApiProperty({ type: StaffingExistingInvoice, nullable: true })
  invoice: StaffingExistingInvoice | null;

  @ApiProperty({ type: Number, nullable: true })
  totalPaise: number | null;

  /** Set when this one was not raised; the others are not affected. */
  @ApiProperty({ type: String, nullable: true })
  error: string | null;
}

/** `POST /invoices/staffing/bulk`. */
export class StaffingBulkRaised {
  @ApiProperty()
  raised: number;

  @ApiProperty()
  failed: number;

  @ApiProperty({ type: [StaffingBulkResult] })
  results: StaffingBulkResult[];
}
