import {
  APPLICATION_CALL_STATUSES,
  type ApplicationCallStatus,
  type CustomFieldValue,
  REQUIREMENT_SALARY_BASES,
  type Page,
  type RequirementSalaryBasis,
} from '@fa/shared';
import { ApiExtraModels, ApiProperty, getSchemaPath } from '@nestjs/swagger';
import { ApplicationFieldResponse } from '../../custom-fields/dto/application-field.response.js';

/** What the public job page shows: the job, never staff, and the client only when the job shows it (D-2151). */
export class PublicJobResponse {
  /** The agency hiring for the job (T-2508). */
  @ApiProperty()
  agencyName: string;

  @ApiProperty()
  title: string;

  /** The client's name when staff chose to show it (T-2054, D-2151); null when hidden (the default). */
  @ApiProperty({ type: String, nullable: true })
  clientName: string | null;

  @ApiProperty({ type: String, nullable: true })
  location: string | null;

  @ApiProperty({ type: String, nullable: true })
  description: string | null;

  @ApiProperty({ type: Number, nullable: true })
  experienceMinYears: number | null;

  @ApiProperty({ type: Number, nullable: true })
  experienceMaxYears: number | null;

  @ApiProperty({ type: String, nullable: true })
  qualification: string | null;

  @ApiProperty({ type: String, nullable: true })
  industry: string | null;

  /** The salary range in paise, as typed by staff, with its basis (T-2079, D-2270); null ends are open. */
  @ApiProperty({ type: 'integer', nullable: true })
  salaryMinPaise: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  salaryMaxPaise: number | null;

  /** What the two amounts mean (T-2054, D-2150). */
  @ApiProperty({ enum: REQUIREMENT_SALARY_BASES })
  salaryBasis: RequirementSalaryBasis;

  /** The agency's own questions the form asks, in form order (T-2511); empty unless the Owner switched one on. */
  @ApiProperty({ type: [ApplicationFieldResponse] })
  customFields: ApplicationFieldResponse[];
}

export class ApplyReceiptResponse {
  @ApiProperty({ description: 'Shown to the applicant, e.g. APP-0001.' })
  reference: string;

  @ApiProperty({
    description:
      'False only when a resume was sent and the agency storage plan is full: the form is kept without it (T-1712).',
  })
  resumeKept: boolean;
}

/** The apply link of a requirement; `token` is null while there is none. */
export class ApplyLinkResponse {
  @ApiProperty({ type: String, nullable: true })
  token: string | null;

  @ApiProperty({ type: String, nullable: true, example: '/apply/abc' })
  path: string | null;

  @ApiProperty()
  applicationCount: number;

  @ApiProperty({
    description:
      'Opens of the public job page while it was live, reloads included (T-1712).',
  })
  pageViews: number;
}

export class JobApplicationRequirement {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  title: string;
}

export class JobApplicationViewer {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

export class JobApplicationClient {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/**
 * Where the applicant is aligned (T-2473, T-2510): the job they were last put on after applying, else the job applied
 * for while their call status is Interested, and its client. Shown to every role that reads the application.
 */
export class JobApplicationAlignedFor {
  @ApiProperty({ type: JobApplicationRequirement })
  requirement: JobApplicationRequirement;

  @ApiProperty({ type: JobApplicationClient })
  client: JobApplicationClient;
}

/** The resume sent with the form (T-1712). */
export class JobApplicationResume {
  @ApiProperty()
  fileName: string;

  @ApiProperty()
  sizeBytes: number;
}

/** The candidate an application was turned into (T-1712). */
export class JobApplicationCandidate {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ description: 'Shown as CAND-0001.' })
  code: number;
}

export class JobApplicationResponse {
  /** False: the caller may open the row. A `LimitedJobApplicationResponse` says true (T-2517). */
  @ApiProperty({ type: Boolean, enum: [false] })
  limited: false;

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

  @ApiProperty({ type: String, nullable: true })
  skills: string | null;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty()
  source: string;

  @ApiProperty({ type: String, nullable: true })
  utmMedium: string | null;

  @ApiProperty({ type: String, nullable: true })
  utmCampaign: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  viewedAt: string | null;

  @ApiProperty({ type: JobApplicationViewer, nullable: true })
  viewedBy: JobApplicationViewer | null;

  @ApiProperty({ type: Number, nullable: true })
  experienceYears: number | null;

  /** The optional profile the applicant typed (T-2481). */
  @ApiProperty({ type: String, nullable: true })
  location: string | null;

  @ApiProperty({ type: String, nullable: true })
  qualification: string | null;

  @ApiProperty({ type: String, nullable: true })
  industry: string | null;

  @ApiProperty({ type: String, nullable: true })
  currentCompany: string | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Current CTC per year in paise.',
  })
  currentCtcPaise: number | null;

  /**
   * The candidate custom values (T-2511), field id to value: the applicant's own answers until it is a candidate, then the
   * candidate's; the applicant's again when that candidate is outside the caller's scope. Without fields hidden from the role.
   */
  @ApiProperty({
    type: 'object',
    additionalProperties: {
      oneOf: [
        { type: 'string' },
        { type: 'number' },
        { type: 'boolean' },
        { type: 'array', items: { type: 'string' } },
      ],
    },
  })
  customFields: Record<string, CustomFieldValue>;

  @ApiProperty({ type: String, nullable: true })
  remark: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  remarkedAt: string | null;

  @ApiProperty({ type: JobApplicationViewer, nullable: true })
  remarkedBy: JobApplicationViewer | null;

  @ApiProperty({ type: JobApplicationResume, nullable: true })
  resume: JobApplicationResume | null;

  @ApiProperty({ type: JobApplicationCandidate, nullable: true })
  candidate: JobApplicationCandidate | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  convertedAt: string | null;

  @ApiProperty({ type: JobApplicationViewer, nullable: true })
  convertedBy: JobApplicationViewer | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: JobApplicationRequirement })
  requirement: JobApplicationRequirement;

  /** Latest call status (T-2472); null until someone logs a call. */
  @ApiProperty({ enum: APPLICATION_CALL_STATUSES, nullable: true })
  callStatus: ApplicationCallStatus | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  callStatusAt: string | null;

  @ApiProperty({ type: JobApplicationViewer, nullable: true })
  callStatusBy: JobApplicationViewer | null;

  /** Who claimed the application (T-2473): the first call status or the Pick action; null while nobody has. */
  @ApiProperty({ type: JobApplicationViewer, nullable: true })
  pickedBy: JobApplicationViewer | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  pickedAt: string | null;

  /** Null before any alignment, unless the applicant is Interested in the job they applied for (T-2510). */
  @ApiProperty({ type: JobApplicationAlignedFor, nullable: true })
  alignedFor: JobApplicationAlignedFor | null;
}

/**
 * An application outside the caller's scope (T-2517, D-22517): who is working the applicant and where, so two people do
 * not call the same person. Never add contact details, answers, notes or dates here.
 */
export class LimitedJobApplicationResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: Boolean, enum: [true] })
  limited: true;

  @ApiProperty()
  name: string;

  @ApiProperty({ type: JobApplicationRequirement })
  requirement: JobApplicationRequirement;

  @ApiProperty({ enum: APPLICATION_CALL_STATUSES, nullable: true })
  callStatus: ApplicationCallStatus | null;

  @ApiProperty({ type: JobApplicationViewer, nullable: true })
  pickedBy: JobApplicationViewer | null;

  @ApiProperty({ type: JobApplicationAlignedFor, nullable: true })
  alignedFor: JobApplicationAlignedFor | null;
}

/** One call status change (T-2472, D-22472): who, when, from, to and the note. */
export class JobApplicationCallChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: APPLICATION_CALL_STATUSES, nullable: true })
  fromStatus: ApplicationCallStatus | null;

  @ApiProperty({ enum: APPLICATION_CALL_STATUSES })
  toStatus: ApplicationCallStatus;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: JobApplicationViewer })
  changedBy: JobApplicationViewer;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class JobApplicationCallChangePage implements Page<JobApplicationCallChangeResponse> {
  @ApiProperty({ type: [JobApplicationCallChangeResponse] })
  items: JobApplicationCallChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** Full rows; with `everyone` also limited ones (T-2517). */
@ApiExtraModels(JobApplicationResponse, LimitedJobApplicationResponse)
export class JobApplicationPage implements Page<
  JobApplicationResponse | LimitedJobApplicationResponse
> {
  @ApiProperty({
    type: 'array',
    items: {
      oneOf: [
        { $ref: getSchemaPath(JobApplicationResponse) },
        { $ref: getSchemaPath(LimitedJobApplicationResponse) },
      ],
    },
  })
  items: (JobApplicationResponse | LimitedJobApplicationResponse)[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class ApplicationSourceCount {
  @ApiProperty({ description: 'The stored source tag.' })
  source: string;

  @ApiProperty()
  count: number;
}

/** Applications per source in the caller's scope, most first; at most `SOURCE_COUNTS_MAX` sources (T-1738b). */
export class ApplicationSourceCountsResponse {
  @ApiProperty({ type: [ApplicationSourceCount] })
  items: ApplicationSourceCount[];

  @ApiProperty({ description: 'Every application matching, in all sources.' })
  total: number;
}
