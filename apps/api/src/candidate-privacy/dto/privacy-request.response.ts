import {
  PRIVACY_REQUEST_KINDS,
  PRIVACY_REQUEST_STATUSES,
  type Page,
  type PrivacyRequestKind,
  type PrivacyRequestStatus,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PrivacyPerson } from './consent.response.js';

export class PrivacyRequestCandidate {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'CAND-0001' })
  code: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  erased: boolean;
}

export class PrivacyRequestResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: PRIVACY_REQUEST_KINDS })
  kind: PrivacyRequestKind;

  @ApiProperty({ enum: PRIVACY_REQUEST_STATUSES })
  status: PrivacyRequestStatus;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: PrivacyRequestCandidate })
  candidate: PrivacyRequestCandidate;

  @ApiProperty({ type: PrivacyPerson })
  requestedBy: PrivacyPerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time' })
  dueAt: string;

  @ApiProperty({ description: 'Open and past its due day.' })
  overdue: boolean;

  @ApiProperty({ type: PrivacyPerson, nullable: true })
  resolvedBy: PrivacyPerson | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  resolvedAt: string | null;

  @ApiProperty({ type: String, nullable: true })
  resolutionNote: string | null;
}

export class PrivacyRequestPage implements Page<PrivacyRequestResponse> {
  @ApiProperty({ type: [PrivacyRequestResponse] })
  items: PrivacyRequestResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** A candidate nobody has touched for the review period (Owner's privacy review list). */
export class PrivacyReviewResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'CAND-0001' })
  code: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ type: PrivacyPerson })
  owner: PrivacyPerson;

  @ApiProperty({ type: String, format: 'date-time' })
  lastChangedAt: string;
}

export class PrivacyReviewPage implements Page<PrivacyReviewResponse> {
  @ApiProperty({ type: [PrivacyReviewResponse] })
  items: PrivacyReviewResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  @ApiProperty({ description: 'The review period in days (the setting).' })
  days: number;
}

export class DataExportContact {
  @ApiProperty()
  channel: string;

  @ApiProperty()
  outcome: string;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class DataExportNote {
  @ApiProperty()
  body: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class DataExportConsent {
  @ApiProperty()
  purpose: string;

  @ApiProperty()
  status: string;

  @ApiProperty()
  source: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class DataExportProfile {
  @ApiProperty({ example: 'CAND-0001' })
  code: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  phone: string;

  @ApiProperty({ type: String, nullable: true })
  email: string | null;

  @ApiProperty({ type: String, nullable: true })
  currentCompany: string | null;

  @ApiProperty({ type: 'integer', nullable: true })
  experienceMonths: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  currentCtcPaise: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  expectedCtcPaise: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  noticePeriodDays: number | null;

  @ApiProperty({ type: String, nullable: true })
  currentLocation: string | null;

  @ApiProperty({ type: String, nullable: true })
  education: string | null;

  @ApiProperty({ type: String, nullable: true })
  skills: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  dateOfBirth: string | null;

  @ApiProperty({ type: String, nullable: true })
  gender: string | null;

  @ApiProperty({ type: String, nullable: true })
  sector: string | null;

  @ApiProperty({ type: String, nullable: true })
  cvSharedWith: string | null;

  @ApiProperty({ type: String, nullable: true })
  notes: string | null;

  @ApiProperty({ type: String, nullable: true })
  resumeFileName: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

/** One custom field value of the candidate (T-845), as the person would read it. */
export class DataExportCustomField {
  @ApiProperty()
  label: string;

  @ApiProperty({ description: 'Yes and No for a yes or no field.' })
  value: string;
}

/** One public job form of the person (T-2114, D-2311), as they sent it. */
export class DataExportJobApplication {
  @ApiProperty({ example: 'APP-0001' })
  reference: string;

  @ApiProperty({ description: 'The job title the form was sent for.' })
  job: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  phone: string;

  @ApiProperty({ type: String, nullable: true })
  email: string | null;

  @ApiProperty({ type: String, nullable: true })
  skills: string | null;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: Number, nullable: true })
  experienceYears: number | null;

  @ApiProperty({ description: 'Where the link was shared.' })
  source: string;

  @ApiProperty({ type: String, nullable: true })
  resumeFileName: string | null;

  /** The agency's own questions they answered (T-2511), archived fields included. */
  @ApiProperty({ type: [DataExportCustomField] })
  customFields: DataExportCustomField[];

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

/** Everything held about one candidate, for an access request (T-839, D-262). */
export class CandidateDataExportResponse {
  @ApiProperty({ type: String, format: 'date-time' })
  exportedAt: string;

  @ApiProperty({ type: DataExportProfile })
  profile: DataExportProfile;

  /** The agency's custom fields with a value for this candidate, archived fields included. */
  @ApiProperty({ type: [DataExportCustomField] })
  customFields: DataExportCustomField[];

  @ApiProperty({ type: [DataExportConsent] })
  consent: DataExportConsent[];

  @ApiProperty({ type: [DataExportNote] })
  notes: DataExportNote[];

  @ApiProperty({ type: [DataExportContact] })
  contacts: DataExportContact[];

  /** Public job forms converted into them, or not converted and sharing their phone or email (T-2114). */
  @ApiProperty({ type: [DataExportJobApplication] })
  jobApplications: DataExportJobApplication[];
}
