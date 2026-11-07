import { STAGES, type Page, type Stage } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { CandidateResumeResponse } from '../../candidates/dto/candidate-resume.response.js';

/** Why a candidate was dropped, in the words the agency chose for vendors (T-882, F-149). Never the staff-facing reason name, no staff, client or job. */
export class VendorRejection {
  @ApiProperty()
  vendorFeedback: string;
}

/**
 * One candidate a vendor submitted, as that vendor sees it (T-701, D-040). It carries nothing
 * about staff, clients, requirements or other vendors: only the details the vendor entered, the
 * pipeline `stage` and the staff `remark` meant for the vendor.
 */
export class VendorSubmissionResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  /** 10 digits (D-025). */
  @ApiProperty({ example: '9876543210' })
  phone: string;

  @ApiProperty({ type: String, nullable: true })
  email: string | null;

  @ApiProperty({ type: String, nullable: true })
  currentLocation: string | null;

  /** Total experience in whole months. */
  @ApiProperty({ type: 'integer', nullable: true })
  experienceMonths: number | null;

  /** Annual CTC in paise. */
  @ApiProperty({ type: 'integer', nullable: true })
  currentCtcPaise: number | null;

  /** Annual CTC in paise. */
  @ApiProperty({ type: 'integer', nullable: true })
  expectedCtcPaise: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  noticePeriodDays: number | null;

  /** The resume the vendor uploaded, or null until it is. */
  @ApiProperty({ type: CandidateResumeResponse, nullable: true })
  resume: CandidateResumeResponse | null;

  /**
   * Where the candidate is in the pipeline: the stage of their most recently changed submission,
   * or null while staff have not put them into one ("Submitted"). Never says which job or client.
   */
  @ApiProperty({ enum: STAGES, nullable: true })
  stage: Stage | null;

  /** The agency's name for `stage` (T-836a), else the default name; null while `stage` is null. */
  @ApiProperty({ type: 'string', nullable: true })
  stageLabel: string | null;

  /** Why the candidate was dropped, only while the latest submission is Dropped with a reason; else null. */
  @ApiProperty({ type: VendorRejection, nullable: true })
  rejection: VendorRejection | null;

  /** A message from staff for the vendor, or null. */
  @ApiProperty({ type: String, nullable: true })
  remark: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  submittedAt: string;
}

export class VendorSubmissionPage implements Page<VendorSubmissionResponse> {
  @ApiProperty({ type: [VendorSubmissionResponse] })
  items: VendorSubmissionResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
