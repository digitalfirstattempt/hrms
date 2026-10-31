import { ApiProperty } from '@nestjs/swagger';
import {
  JOINING_DOCUMENT_STATUSES,
  JOINING_DOCUMENT_TYPES,
  type JoiningDocumentStatus,
  type JoiningDocumentType,
} from '@fa/shared';
import { SubmissionPerson } from '../../submissions/dto/submission.response.js';

/** One document of the joining kit and where it stands. */
export class JoiningDocumentResponse {
  @ApiProperty({ enum: JOINING_DOCUMENT_TYPES })
  documentType: JoiningDocumentType;

  @ApiProperty({ enum: JOINING_DOCUMENT_STATUSES })
  status: JoiningDocumentStatus;

  /** Who last ticked or unticked it; null while nobody has. */
  @ApiProperty({ type: SubmissionPerson, nullable: true })
  tickedBy: SubmissionPerson | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  tickedAt: string | null;
}

/** The whole kit of one joining: every document on the list, in list order. */
export class JoiningDocumentsResponse {
  @ApiProperty({ type: [JoiningDocumentResponse] })
  items: JoiningDocumentResponse[];

  /** How many are still `PENDING`. */
  @ApiProperty({ type: 'integer' })
  pendingCount: number;
}
