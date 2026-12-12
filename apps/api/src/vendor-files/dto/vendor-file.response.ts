import {
  VENDOR_DOC_REQUEST_KINDS,
  VENDOR_DOCUMENT_SOURCES,
  type Page,
  type VendorDocRequestKind,
  type VendorDocumentSource,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

const MIME_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];

/** One file kept on a vendor (T-2461, D-22461). The storage key is never sent. */
export class VendorFileResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: VENDOR_DOC_REQUEST_KINDS })
  kind: VendorDocRequestKind;

  @ApiProperty()
  title: string;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  expiresOn: string | null;

  @ApiProperty()
  fileName: string;

  @ApiProperty({ enum: MIME_TYPES })
  mimeType: string;

  @ApiProperty()
  sizeBytes: number;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({
    description: "The staff member's name, or the vendor for a portal upload.",
  })
  uploadedBy: string;

  @ApiProperty({ description: 'True when the vendor uploaded it.' })
  byVendor: boolean;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;
}

export class VendorFilePage implements Page<VendorFileResponse> {
  @ApiProperty({ type: [VendorFileResponse] })
  items: VendorFileResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** One row of a vendor's "All documents" list, whatever table it comes from (D-22461). */
export class VendorDocumentRow {
  @ApiProperty({ enum: VENDOR_DOCUMENT_SOURCES })
  source: VendorDocumentSource;

  @ApiProperty({
    format: 'uuid',
    description:
      'The vendor file, request file or agreement version id; the vendor id for the signed agreement.',
  })
  id: string;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'The document request of a REQUEST row.',
  })
  requestId: string | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'The commercial agreement version of an AGREEMENT row; null for the signed agreement.',
  })
  agreementId: string | null;

  @ApiProperty({ enum: VENDOR_DOC_REQUEST_KINDS })
  kind: VendorDocRequestKind;

  @ApiProperty()
  title: string;

  @ApiProperty()
  fileName: string;

  @ApiProperty()
  sizeBytes: number;

  @ApiProperty({ type: String, format: 'date-time' })
  uploadedAt: string;

  @ApiProperty({ type: String, nullable: true })
  uploadedBy: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  expiresOn: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;

  @ApiProperty({
    description:
      "The API path (under /api/v1) of the source's own download route.",
  })
  downloadUrl: string;
}

export class VendorDocumentRowPage implements Page<VendorDocumentRow> {
  @ApiProperty({ type: [VendorDocumentRow] })
  items: VendorDocumentRow[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/**
 * Every file a vendor has (D-22461): the `vendor_files` page, plus the other sources as a bounded list (the latest file
 * of each document request, the signed agreement, agreement version PDFs), at most `VENDOR_DOCUMENT_OTHERS_MAX` of each.
 */
export class VendorAllDocumentsResponse {
  @ApiProperty({ type: VendorDocumentRowPage })
  files: VendorDocumentRowPage;

  @ApiProperty({ type: [VendorDocumentRow] })
  others: VendorDocumentRow[];

  @ApiProperty({
    description: 'True when a source had more rows than the list carries.',
  })
  othersTruncated: boolean;
}
