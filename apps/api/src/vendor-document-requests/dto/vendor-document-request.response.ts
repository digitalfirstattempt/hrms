import {
  VENDOR_DOC_REQUEST_EVENT_KINDS,
  VENDOR_DOC_REQUEST_KINDS,
  VENDOR_DOC_REQUEST_STATUSES,
  type Page,
  type VendorDocRequestEventKind,
  type VendorDocRequestKind,
  type VendorDocRequestStatus,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

/** One version of a sent file. Never the storage key. */
export class VendorDocRequestFileResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** 1 for the first file, 2 for the first correction, and so on. */
  @ApiProperty({ type: 'integer' })
  version: number;

  @ApiProperty()
  fileName: string;

  @ApiProperty()
  mimeType: string;

  @ApiProperty({ type: 'integer' })
  sizeBytes: number;

  @ApiProperty({ type: String, format: 'date-time' })
  uploadedAt: string;
}

/** A document request as staff read it (T-877, F-144, D-333). */
export class VendorDocRequestResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: VENDOR_DOC_REQUEST_KINDS })
  kind: VendorDocRequestKind;

  @ApiProperty()
  label: string;

  @ApiProperty({ enum: VENDOR_DOC_REQUEST_STATUSES })
  status: VendorDocRequestStatus;

  @ApiProperty({ type: PersonSummary })
  requestedBy: PersonSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  /** The newest comment on the request, staff's or the vendor's; null when none. */
  @ApiProperty({ type: String, nullable: true })
  latestComment: string | null;

  @ApiProperty({ type: [VendorDocRequestFileResponse] })
  files: VendorDocRequestFileResponse[];

  /** Whether the caller may comment, accept or cancel (the role writes and the request is open). */
  @ApiProperty()
  canAct: boolean;
}

export class VendorDocRequestPage implements Page<VendorDocRequestResponse> {
  @ApiProperty({ type: [VendorDocRequestResponse] })
  items: VendorDocRequestResponse[];

  @ApiProperty({ type: 'integer' })
  total: number;

  @ApiProperty({ type: 'integer' })
  page: number;

  @ApiProperty({ type: 'integer' })
  pageSize: number;
}

/** One line of the history: who, when, what (D-335). `by` is null for the vendor. */
export class VendorDocRequestEventResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  requestId: string;

  @ApiProperty()
  requestLabel: string;

  @ApiProperty({ enum: VENDOR_DOC_REQUEST_EVENT_KINDS })
  kind: VendorDocRequestEventKind;

  @ApiProperty({ type: String, nullable: true })
  comment: string | null;

  @ApiProperty({ type: 'integer', nullable: true })
  fileVersion: number | null;

  @ApiProperty({ type: PersonSummary, nullable: true })
  by: PersonSummary | null;

  @ApiProperty({ type: String, format: 'date-time' })
  at: string;
}

export class VendorDocRequestEventPage implements Page<VendorDocRequestEventResponse> {
  @ApiProperty({ type: [VendorDocRequestEventResponse] })
  items: VendorDocRequestEventResponse[];

  @ApiProperty({ type: 'integer' })
  total: number;

  @ApiProperty({ type: 'integer' })
  page: number;

  @ApiProperty({ type: 'integer' })
  pageSize: number;
}

/** A history line as the vendor reads it: no staff name (D-335). */
export class PortalDocRequestEventResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: VENDOR_DOC_REQUEST_EVENT_KINDS })
  kind: VendorDocRequestEventKind;

  @ApiProperty({ type: String, nullable: true })
  comment: string | null;

  @ApiProperty({ type: 'integer', nullable: true })
  fileVersion: number | null;

  @ApiProperty()
  byVendor: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  at: string;
}

/** A document request as the vendor reads it: its own, with the history, no staff or vendor field. */
export class PortalDocRequestResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: VENDOR_DOC_REQUEST_KINDS })
  kind: VendorDocRequestKind;

  @ApiProperty()
  label: string;

  @ApiProperty({ enum: VENDOR_DOC_REQUEST_STATUSES })
  status: VendorDocRequestStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: [VendorDocRequestFileResponse] })
  files: VendorDocRequestFileResponse[];

  @ApiProperty({ type: [PortalDocRequestEventResponse] })
  history: PortalDocRequestEventResponse[];

  /** The vendor may send a file now (Requested or Correction needed, review not rejected). */
  @ApiProperty()
  canUpload: boolean;
}

export class PortalDocRequestPage implements Page<PortalDocRequestResponse> {
  @ApiProperty({ type: [PortalDocRequestResponse] })
  items: PortalDocRequestResponse[];

  @ApiProperty({ type: 'integer' })
  total: number;

  @ApiProperty({ type: 'integer' })
  page: number;

  @ApiProperty({ type: 'integer' })
  pageSize: number;
}
