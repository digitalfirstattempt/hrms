import {
  APPLICATION_CALL_STATUSES,
  type ApplicationCallStatus,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import {
  PartnerCandidateDetails,
  SubmissionPerson,
  SubmissionVendorSummary,
} from '../../submissions/dto/submission.response.js';

/** A vendor's candidate on no job yet, as Partner applications lists it (T-2543, D-22543). */
export class PartnerCandidateResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 12 })
  code: number;

  @ApiProperty()
  name: string;

  @ApiProperty({ type: SubmissionVendorSummary, nullable: true })
  vendor: SubmissionVendorSummary | null;

  @ApiProperty({ type: PartnerCandidateDetails })
  partnerCandidate: PartnerCandidateDetails;

  /** When the vendor sent the candidate. */
  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  /** The latest of the four call statuses in the contact log; null when nobody called. */
  @ApiProperty({ enum: APPLICATION_CALL_STATUSES, nullable: true })
  callStatus: ApplicationCallStatus | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  callStatusAt: string | null;

  @ApiProperty({ type: SubmissionPerson, nullable: true })
  callStatusBy: SubmissionPerson | null;

  /** Who logged the first call, and when. */
  @ApiProperty({ type: SubmissionPerson, nullable: true })
  pickedBy: SubmissionPerson | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  pickedAt: string | null;

  /** False while the candidate is marked do not contact. */
  @ApiProperty()
  canLogCall: boolean;

  /** Whether the caller may put the candidate on a requirement (`candidateWriteScope`). */
  @ApiProperty()
  canAddToRequirement: boolean;
}

export class PartnerCandidatePage implements Page<PartnerCandidateResponse> {
  @ApiProperty({ type: [PartnerCandidateResponse] })
  items: PartnerCandidateResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
