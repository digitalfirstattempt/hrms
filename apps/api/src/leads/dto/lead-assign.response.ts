import { ApiProperty } from '@nestjs/swagger';
import { SubmissionResponse } from '../../submissions/dto/submission.response.js';
import { LeadResponse } from './lead.response.js';

/** A lead assigned to a requirement: the lead (now converted) and the submission it created. */
export class LeadAssignResponse {
  @ApiProperty({ type: LeadResponse })
  lead: LeadResponse;

  /** The candidate at Interested for the requirement, owned by the caller. */
  @ApiProperty({ type: SubmissionResponse })
  submission: SubmissionResponse;
}
