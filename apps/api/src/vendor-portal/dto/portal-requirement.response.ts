import {
  CANDIDATE_FIELD_TYPES,
  CLIENT_CUSTOM_FIELD_TYPES,
  CLIENT_SUBMISSION_FIELDS,
  type ClientCustomFieldType,
  type CandidateFieldType,
  PAYOUT_TERM_KINDS,
  PRESCREEN_QUESTION_TYPES,
  REQUIREMENT_SALARY_BASES,
  type RequirementSalaryBasis,
  type PayoutTermKind,
  VENDOR_JOB_RESPONSES,
  type Page,
  type PrescreenQuestionType,
  type VendorJobResponseKind,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { RESUME_MIME_TYPES } from '../../candidates/resume-file.js';
import { PaginationQuery } from '../../common/pagination.query.js';

/** A pre-screening question as a vendor sees it: the text, the type and whether it is required. Never the answer key or points (T-881, D-181). */
export class PortalQuestion {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  text: string;

  @ApiProperty({ enum: PRESCREEN_QUESTION_TYPES })
  type: PrescreenQuestionType;

  @ApiProperty()
  mandatory: boolean;
}

/**
 * One of the agency's custom candidate fields required at submission, as a vendor fills it (T-2406, D-22406): the
 * label, type, choices and hint only. Never a hidden or optional field, and nothing else of the field's settings.
 */
export class PortalRequiredCustomField {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  label: string;

  @ApiProperty({ enum: CANDIDATE_FIELD_TYPES, enumName: 'CandidateFieldType' })
  type: CandidateFieldType;

  /** The choices of a `SELECT` field; empty for any other type. */
  @ApiProperty({ type: [String] })
  options: string[];

  @ApiProperty({ type: String, nullable: true })
  hint: string | null;
}

/**
 * One of the job's client's own submission fields as a vendor answers it (T-2457a, D-22502): the question, its type,
 * its choices and whether it is required. Never the client's id or name, or who wrote the question.
 */
export class PortalClientField {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  label: string;

  @ApiProperty({
    enum: CLIENT_CUSTOM_FIELD_TYPES,
    enumName: 'ClientCustomFieldType',
  })
  type: ClientCustomFieldType;

  /** The choices of a `CHOICE` field; empty for any other type. */
  @ApiProperty({ type: [String] })
  options: string[];

  @ApiProperty()
  required: boolean;
}

/** The signed-in vendor's own answer to a job (T-879, D-258). */
export class PortalJobResponse {
  @ApiProperty({ enum: VENDOR_JOB_RESPONSES })
  response: VendorJobResponseKind;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  /** When the answer was last given or changed. */
  @ApiProperty({ format: 'date-time' })
  respondedAt: Date;
}

/** The JD file staff attached to the job (T-2151b, D-22151b): its name, type and size; the file is `GET .../:id/jd-file`. */
export class PortalJdFile {
  @ApiProperty()
  fileName: string;

  @ApiProperty({ enum: RESUME_MIME_TYPES })
  mimeType: string;

  @ApiProperty()
  sizeBytes: number;
}

/**
 * A requirement shared with the signed-in vendor (T-705, D-051). User decision: a vendor sees the
 * job title, the location, the salary range with its basis (D-2270), the job text and the questions to answer, and
 * **nothing else** — no client (unless the job shows its name, D-2151), code, fee, priority,
 * openings, status, owner, assignees or submissions.
 */
export class PortalRequirementResponse {
  /** The requirement's id, used for its detail and JD download. */
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  title: string;

  /** The client's name when staff chose to show it on this job (T-2054, D-2151); null when it is hidden (the default). */
  @ApiProperty({ type: String, nullable: true })
  clientName: string | null;

  /** Extra candidate fields the client needs before a candidate is put forward (T-2316): `CLIENT_SUBMISSION_FIELDS` keys. */
  @ApiProperty({ enum: CLIENT_SUBMISSION_FIELDS, isArray: true })
  requiredSubmissionFields: string[];

  @ApiProperty({ type: String, nullable: true })
  location: string | null;

  /** The salary range in paise, as typed by staff, with its basis (T-2079, D-2270); null ends are open. */
  @ApiProperty({ type: 'integer', nullable: true })
  salaryMinPaise: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  salaryMaxPaise: number | null;

  /** What the two amounts mean (T-2054, D-2150). */
  @ApiProperty({ enum: REQUIREMENT_SALARY_BASES })
  salaryBasis: RequirementSalaryBasis;

  /** The job text (the JD), as plain text with line breaks; null when none was written. */
  @ApiProperty({ type: String, nullable: true })
  description: string | null;

  /** The live pre-screening questions to answer when the candidate is put forward (T-881, D-181). */
  @ApiProperty({ type: [PortalQuestion] })
  prescreenQuestions: PortalQuestion[];

  /**
   * The agency's custom fields that must be filled on the candidate before it is put forward on this job (T-2406,
   * D-22406). Empty on a job published to every vendor, where the check is skipped (D-945).
   */
  @ApiProperty({ type: [PortalRequiredCustomField] })
  requiredCustomFields: PortalRequiredCustomField[];

  /**
   * The client's own live submission fields, in form order (T-2457a, D-22502), on assigned and published jobs alike;
   * empty when the client asks none.
   */
  @ApiProperty({ type: [PortalClientField] })
  clientFields: PortalClientField[];

  /** The JD file staff attached, or null when there is none (T-2151b, D-22151b). */
  @ApiProperty({ type: PortalJdFile, nullable: true })
  jdFile: PortalJdFile | null;

  /** This vendor's answer, or null when it has not answered (T-879, D-258). */
  @ApiProperty({ type: PortalJobResponse, nullable: true })
  myResponse: PortalJobResponse | null;
}

export class PortalRequirementPage implements Page<PortalRequirementResponse> {
  @ApiProperty({ type: [PortalRequirementResponse] })
  items: PortalRequirementResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/**
 * `q` matches the job title or location. Only open, not archived requirements shared with the
 * signed-in vendor are listed, newest first.
 */
export class ListPortalRequirementsQuery extends PaginationQuery {}

export class PortalPayoutSlabTier {
  @ApiProperty()
  fromJoinings: number;

  @ApiProperty()
  amountPaise: number;
}

/** The vendor's own payout term on one shared job (T-1791, Excel FLOW-015): the rate fields only, no staff, client or other vendor. */
export class PortalPayoutTermResponse {
  @ApiProperty({ enum: PAYOUT_TERM_KINDS })
  kind: PayoutTermKind;

  @ApiProperty({ type: Number, nullable: true })
  amountPaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  basisPoints: number | null;

  @ApiProperty({ type: [PortalPayoutSlabTier], nullable: true })
  slabs: PortalPayoutSlabTier[] | null;

  /** The days the job promises a replacement for (T-2308); the payout is guarded for them. Null = the vendor's own terms decide. */
  @ApiProperty({ type: 'integer', nullable: true })
  replacementDays: number | null;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: string;
}

/**
 * The answer of `GET /vendor-portal/requirements/:id/payout-term` (T-2412): `term` is null when no term is set for this
 * vendor on the job, so the vendor's default terms apply. `paymentDays` are the vendor's own and come either way (T-2561).
 * A job out of the vendor's scope is still 404.
 */
export class PortalJobPayoutTermResponse {
  @ApiProperty({ type: PortalPayoutTermResponse, nullable: true })
  term: PortalPayoutTermResponse | null;

  /**
   * Days after joining a payout falls due under the vendor's terms today, as on its Lineups (`paymentDaysOn`, T-2561);
   * null when none are agreed.
   */
  @ApiProperty({ type: 'integer', nullable: true, example: 60 })
  paymentDays: number | null;
}
