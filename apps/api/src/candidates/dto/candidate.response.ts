import {
  CANDIDATE_GENDERS,
  CANDIDATE_SOURCES,
  type CandidateGender,
  type CandidateSource,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { CandidateResumeResponse } from './candidate-resume.response.js';

/** The recruiter in charge of a candidate. */
export class CandidateOwnerSummary {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** The partner agency that submitted a candidate (T-307). Staff only; vendors never see this class. */
export class CandidateVendorSummary {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code, shown as VEN-0001. */
  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;
}

/** The recruiter seat of the vendor that added a candidate (T-1140, D-432). Staff only. */
export class CandidateVendorSeat {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** A candidate, in the list and as the body of every write. */
export class CandidateResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code, shown as CAND-0001. */
  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;

  /** 10 digits (D-025). */
  @ApiProperty({ example: '9876543210' })
  phone: string;

  @ApiProperty({ type: String, nullable: true })
  email: string | null;

  @ApiProperty({ type: String, nullable: true })
  currentCompany: string | null;

  /** Total experience in whole months. */
  @ApiProperty({ type: 'integer', nullable: true })
  experienceMonths: number | null;

  /** Annual CTC in paise. */
  @ApiProperty({ type: 'integer', nullable: true })
  currentCtcPaise: number | null;

  /** Annual CTC in paise. */
  @ApiProperty({ type: 'integer', nullable: true })
  expectedCtcPaise: number | null;

  /** 0 = can join at once. */
  @ApiProperty({ type: 'integer', nullable: true })
  noticePeriodDays: number | null;

  @ApiProperty({ type: String, nullable: true })
  currentLocation: string | null;

  @ApiProperty({ type: String, nullable: true })
  education: string | null;

  /** Comma-separated skills (T-1713). */
  @ApiProperty({ type: String, nullable: true })
  skills: string | null;

  @ApiProperty({ type: Boolean, nullable: true })
  ownsTwoWheeler: boolean | null;

  @ApiProperty({ type: String, nullable: true })
  notes: string | null;

  /** `YYYY-MM-DD` (T-1647). */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  dateOfBirth: string | null;

  @ApiProperty({ enum: CANDIDATE_GENDERS, nullable: true })
  gender: CandidateGender | null;

  @ApiProperty({ type: String, nullable: true })
  sector: string | null;

  /** Where the candidate came from (T-2056); null = not recorded. */
  @ApiProperty({ enum: CANDIDATE_SOURCES, nullable: true })
  source: CandidateSource | null;

  /** Who the CV was shared with; null = not shared. */
  @ApiProperty({ type: String, nullable: true })
  cvSharedWith: string | null;

  /**
   * Values of the agency's custom fields, field id to value (T-845, F-112). Includes values of archived fields; the
   * forms show only live fields (`GET /candidate-fields`).
   */
  @ApiProperty({
    type: 'object',
    additionalProperties: {
      oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }],
    },
  })
  customFields: Record<string, string | number | boolean>;

  /** The vendor that submitted this candidate, or null for one staff added (T-307, D-040). */
  @ApiProperty({ type: CandidateVendorSummary, nullable: true })
  vendor: CandidateVendorSummary | null;

  /**
   * The internal recruiter credited with this vendor application (T-1902, D-1735): the recruiter the vendor was mapped
   * to when it submitted the candidate. Null for staff candidates and unmapped vendors; never changed by a re-mapping.
   */
  @ApiProperty({ type: CandidateVendorSeat, nullable: true })
  vendorRecruiter: CandidateVendorSeat | null;

  /**
   * The vendor's recruiter seat that added this candidate. Owner and Manager only (a seat's name is the vendor's staff,
   * T-1140, D-432): null for every other role, for staff candidates and for the vendor's main login.
   */
  @ApiProperty({ type: CandidateVendorSeat, nullable: true })
  vendorSeat: CandidateVendorSeat | null;

  /** A message from staff to the vendor, shown in the vendor's "My submissions". Only on a vendor's candidate. */
  @ApiProperty({ type: String, nullable: true })
  vendorRemark: string | null;

  /** The current resume; the file itself is `GET /candidates/:id/resume`. */
  @ApiProperty({ type: CandidateResumeResponse, nullable: true })
  resume: CandidateResumeResponse | null;

  @ApiProperty({ type: CandidateOwnerSummary })
  owner: CandidateOwnerSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;
}

export class CandidatePage implements Page<CandidateResponse> {
  @ApiProperty({ type: [CandidateResponse] })
  items: CandidateResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** A candidate that already has the phone number or email, and that the caller can see. */
export class CandidateMatch {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;

  @ApiProperty()
  phone: string;

  @ApiProperty({ type: String, nullable: true })
  email: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;
}

/**
 * Whether a phone number or email is taken, by any candidate, archived or not. A candidate
 * outside the caller's scope only sets the flag; it is not listed.
 */
export class CandidateDuplicatesResponse {
  @ApiProperty()
  phoneTaken: boolean;

  @ApiProperty()
  emailTaken: boolean;

  /** At most two: one per field. */
  @ApiProperty({ type: [CandidateMatch] })
  matches: CandidateMatch[];
}
