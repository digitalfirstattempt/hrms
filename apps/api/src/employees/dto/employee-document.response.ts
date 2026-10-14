import {
  EMPLOYEE_DOCUMENT_MIME_TYPES,
  type EmployeeDocumentMimeType,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** Who uploaded a document. */
export class DocumentUploader {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** One live (not archived) document of an employee. The file itself is `GET /employees/:id/documents/:documentId`. */
export class EmployeeDocumentResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** The name the file was uploaded with. */
  @ApiProperty()
  fileName: string;

  @ApiProperty({ enum: EMPLOYEE_DOCUMENT_MIME_TYPES })
  mimeType: EmployeeDocumentMimeType;

  @ApiProperty()
  sizeBytes: number;

  /** Audit: when it was uploaded and by whom. */
  @ApiProperty({ type: String, format: 'date-time' })
  uploadedAt: string;

  @ApiProperty({ type: DocumentUploader })
  uploadedBy: DocumentUploader;
}

export class EmployeeDocumentPage implements Page<EmployeeDocumentResponse> {
  @ApiProperty({ type: [EmployeeDocumentResponse] })
  items: EmployeeDocumentResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
