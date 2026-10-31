import type { Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { SubmissionPerson } from '../../submissions/dto/submission.response.js';

/** One version of an offer letter. The values were copied when it was prepared. */
export class OfferLetterResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  submissionId: string;

  /** 1 for the first letter, then 2, 3, ... for each edit. The highest is the current letter. */
  @ApiProperty({ type: 'integer' })
  version: number;

  /** `YYYY-MM-DD`. */
  @ApiProperty({ example: '2026-11-03' })
  joiningDate: string;

  @ApiProperty()
  designation: string;

  @ApiProperty({ type: 'integer' })
  annualCtcPaise: number;

  @ApiProperty()
  candidateName: string;

  @ApiProperty()
  clientName: string;

  @ApiProperty()
  jobTitle: string;

  /** The text as saved, with its `{{placeholders}}`; what an edit starts from. */
  @ApiProperty()
  body: string;

  /** The text with the placeholders filled, as the PDF prints it. */
  @ApiProperty()
  renderedBody: string;

  @ApiProperty({ type: SubmissionPerson })
  createdBy: SubmissionPerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class OfferLetterPage implements Page<OfferLetterResponse> {
  @ApiProperty({ type: [OfferLetterResponse] })
  items: OfferLetterResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
