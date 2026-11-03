import {
  VENDOR_TICKET_KINDS,
  VENDOR_TICKET_STATUSES,
  type Page,
  type VendorTicketKind,
  type VendorTicketStatus,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

export class TicketPerson {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

export class TicketVendor {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: 'integer' })
  code: number;

  @ApiProperty()
  name: string;
}

/** The candidate a SUBMISSION ticket is about. */
export class TicketCandidate {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: 'integer' })
  code: number;

  @ApiProperty()
  name: string;
}

/** The payout a PAYOUT ticket is about. */
export class TicketPayout {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: 'integer' })
  code: number;

  @ApiProperty({ type: 'integer' })
  amountPaise: number;
}

export class TicketEvidenceResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  fileName: string;

  @ApiProperty()
  mimeType: string;

  @ApiProperty({ type: 'integer' })
  sizeBytes: number;

  @ApiProperty({ type: String, format: 'date-time' })
  uploadedAt: string;

  /** True when the vendor attached it, false when staff did. */
  @ApiProperty()
  byVendor: boolean;
}

/** One step of the ticket's audit trail. The vendor sees the notes but never which staff member wrote them. */
export class TicketStepResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Null on the first step, when the vendor raised the ticket. */
  @ApiProperty({ enum: VENDOR_TICKET_STATUSES, nullable: true })
  fromStatus: VendorTicketStatus | null;

  @ApiProperty({ enum: VENDOR_TICKET_STATUSES })
  toStatus: VendorTicketStatus;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  at: string;

  @ApiProperty()
  byVendor: boolean;
}

export class StaffTicketStepResponse extends TicketStepResponse {
  /** The staff member; null for the vendor's own raise. */
  @ApiProperty({ type: TicketPerson, nullable: true })
  by: TicketPerson | null;
}

/** What staff see of a ticket (T-884, D-219). */
export class VendorTicketResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: 'integer' })
  code: number;

  @ApiProperty({ enum: VENDOR_TICKET_KINDS })
  kind: VendorTicketKind;

  @ApiProperty({ enum: VENDOR_TICKET_STATUSES })
  status: VendorTicketStatus;

  @ApiProperty()
  subject: string;

  @ApiProperty()
  description: string;

  @ApiProperty({ type: TicketVendor })
  vendor: TicketVendor;

  @ApiProperty({ type: TicketCandidate, nullable: true })
  candidate: TicketCandidate | null;

  @ApiProperty({ type: TicketPayout, nullable: true })
  payout: TicketPayout | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, nullable: true })
  resolutionNote: string | null;

  @ApiProperty({ type: TicketPerson, nullable: true })
  resolvedBy: TicketPerson | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  resolvedAt: string | null;

  @ApiProperty({ type: [TicketEvidenceResponse] })
  evidence: TicketEvidenceResponse[];

  /** Oldest first. */
  @ApiProperty({ type: [StaffTicketStepResponse] })
  steps: StaffTicketStepResponse[];

  /** Whether this caller may take the ticket into review, add evidence and decide it (live ticket, allowed role). */
  @ApiProperty()
  canAct: boolean;
}

export class VendorTicketPage implements Page<VendorTicketResponse> {
  @ApiProperty({ type: [VendorTicketResponse] })
  items: VendorTicketResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/**
 * What the portal sends a vendor about its own ticket: no vendor, staff name or other vendor's data.
 * The resolution and review notes are written for the vendor.
 */
export class PortalTicketResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: 'integer' })
  code: number;

  @ApiProperty({ enum: VENDOR_TICKET_KINDS })
  kind: VendorTicketKind;

  @ApiProperty({ enum: VENDOR_TICKET_STATUSES })
  status: VendorTicketStatus;

  @ApiProperty()
  subject: string;

  @ApiProperty()
  description: string;

  @ApiProperty({ type: TicketCandidate, nullable: true })
  candidate: TicketCandidate | null;

  @ApiProperty({ type: TicketPayout, nullable: true })
  payout: TicketPayout | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, nullable: true })
  resolutionNote: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  resolvedAt: string | null;

  @ApiProperty({ type: [TicketEvidenceResponse] })
  evidence: TicketEvidenceResponse[];

  @ApiProperty({ type: [TicketStepResponse] })
  steps: TicketStepResponse[];
}

export class PortalTicketPage implements Page<PortalTicketResponse> {
  @ApiProperty({ type: [PortalTicketResponse] })
  items: PortalTicketResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
