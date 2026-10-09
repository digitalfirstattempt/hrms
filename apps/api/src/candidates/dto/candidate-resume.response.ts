import { ApiProperty } from '@nestjs/swagger';
import { RESUME_MIME_TYPES, type ResumeMimeType } from '../resume-file.js';

/** A candidate's current resume. The file itself is `GET /candidates/:id/resume`. */
export class CandidateResumeResponse {
  /** The name the file was uploaded with. */
  @ApiProperty()
  fileName: string;

  @ApiProperty({ enum: RESUME_MIME_TYPES })
  mimeType: ResumeMimeType;

  @ApiProperty()
  sizeBytes: number;

  @ApiProperty({ type: String, format: 'date-time' })
  uploadedAt: string;
}
