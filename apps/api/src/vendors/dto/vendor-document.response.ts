import {
  VENDOR_DOCUMENT_EVENT_KINDS,
  VENDOR_DOCUMENT_KINDS,
  VENDOR_DOCUMENT_STATES,
  type Page,
  type VendorDocumentEventKind,
  type VendorDocumentKind,
  type VendorDocumentState,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

/** One of a vendor's four documents and where its review stands (T-885, F-152, D-249). */
export class VendorDocumentResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: VENDOR_DOCUMENT_KINDS })
  kind: VendorDocumentKind;

  /** `EXPIRED` once the expiry day has passed, `DUE` from the review day, else `CURRENT`. */
  @ApiProperty({ enum: VENDOR_DOCUMENT_STATES })
  state: VendorDocumentState;

  @ApiProperty({ type: 'integer' })
  reviewIntervalDays: number;

  /** The day the document itself lapses; null = none. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  expiresOn: string | null;

  /** The day it is next reviewed (`YYYY-MM-DD`). */
  @ApiProperty({ type: String, format: 'date' })
  dueOn: string;

  /** The day a change was reported and not yet verified; null = none waiting. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  changeReportedOn: string | null;

  /** Null until staff verify it for the first time. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastVerifiedAt: string | null;

  @ApiProperty({ type: PersonSummary, nullable: true })
  verifiedBy: PersonSummary | null;
}

/** One re-verification, reported change or schedule change of a vendor document (D-250). */
export class VendorDocumentEventResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: VENDOR_DOCUMENT_KINDS })
  documentKind: VendorDocumentKind;

  @ApiProperty({ enum: VENDOR_DOCUMENT_EVENT_KINDS })
  kind: VendorDocumentEventKind;

  /** The review day after this event. */
  @ApiProperty({ type: String, format: 'date' })
  dueOn: string;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: PersonSummary })
  changedBy: PersonSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class VendorDocumentEventPage implements Page<VendorDocumentEventResponse> {
  @ApiProperty({ type: [VendorDocumentEventResponse] })
  items: VendorDocumentEventResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
