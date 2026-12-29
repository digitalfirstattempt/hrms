import {
  CLIENT_FEE_CTC_BASES,
  CLIENT_SOURCING_FEE_BASES,
  CLIENT_SUBMISSION_FIELDS,
  type ClientFeeCtcBasis,
  type ClientSourcingFeeBasis,
  REQUIREMENT_APPROVAL_STATUSES,
  REQUIREMENT_COMMERCIAL_STATUSES,
  REQUIREMENT_FILLED_RULES,
  REQUIREMENT_OVERRIDE_STATES,
  REQUIREMENT_GENDERS,
  REQUIREMENT_PRIORITIES,
  REQUIREMENT_SALARY_BASES,
  REQUIREMENT_STATUSES,
  type CustomFieldValue,
  ROLES,
  type Page,
  type RequirementApprovalStatus,
  type RequirementCommercialStatus,
  type RequirementFilledRule,
  type RequirementGender,
  type RequirementOverrideState,
  type RequirementPriority,
  type RequirementSalaryBasis,
  type RequirementStatus,
  type Role,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RESUME_MIME_TYPES } from '../../candidates/resume-file.js';
import { ClientCustomFieldResponse } from '../../clients/dto/client-custom-fields.dto.js';
import {
  BillingTermsResponse,
  FeeSlabBody,
  PaymentTermsResponse,
} from '../../clients/dto/billing-terms.response.js';

/** The JD file's details (T-2151); the file itself is `GET /requirements/:id/jd-file`. */
export class RequirementJdFileResponse {
  @ApiProperty()
  fileName: string;

  @ApiProperty({ enum: RESUME_MIME_TYPES })
  mimeType: string;

  @ApiProperty()
  sizeBytes: number;

  @ApiProperty({ type: String, format: 'date-time' })
  uploadedAt: string;
}

/** The job's payment days as billing uses them, and the job's own days while they are not in force (T-2508, D-22508f). */
export class RequirementPaymentTermsResponse extends PaymentTermsResponse {
  /** The job's own payment days that billing does not use yet; null when they are in force or the job has none. */
  @ApiProperty({ type: 'integer', nullable: true })
  heldDays: number | null;

  /** Why `heldDays` are not in force; null without them. */
  @ApiProperty({ enum: REQUIREMENT_OVERRIDE_STATES, nullable: true })
  heldBy: RequirementOverrideState | null;
}

/** The client a requirement belongs to. `code` is shown as CLI-0001. */
export class RequirementClientSummary {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;
}

/** The client of a requirement as a fee role reads it: the identity plus the sourcing fee terms (T-2321). */
export class RequirementFeeClientSummary extends RequirementClientSummary {
  /** The extra candidate fields the client requires before a candidate is put forward (T-2322). Every role reads it, read-only. */
  @ApiProperty({ enum: CLIENT_SUBMISSION_FIELDS, isArray: true })
  requiredSubmissionFields: string[];

  /** The client's own questions asked when a candidate is put forward (T-2457, D-22457): live ones in form order, every role. */
  @ApiProperty({ type: [ClientCustomFieldResponse] })
  submissionCustomFields: ClientCustomFieldResponse[];

  /** The one-time sourcing fee in paise; null when it is a percent or none. Fee roles only. */
  @ApiPropertyOptional({ type: Number, nullable: true })
  sourcingFeePaise?: number | null;

  /** The sourcing fee as a share of its basis, in basis points; null when flat or none. Fee roles only. */
  @ApiPropertyOptional({ type: Number, nullable: true })
  sourcingFeeBasisPoints?: number | null;

  /** What the percent sourcing fee is a share of; null = it follows the client's `feeCtcBasis`. Fee roles only. */
  @ApiPropertyOptional({ enum: CLIENT_SOURCING_FEE_BASES, nullable: true })
  sourcingFeeCtcBasis?: ClientSourcingFeeBasis | null;

  /** The client's recurring-fee basis; null = annual CTC. Fee roles only. */
  @ApiPropertyOptional({ enum: CLIENT_FEE_CTC_BASES, nullable: true })
  feeCtcBasis?: ClientFeeCtcBasis | null;

  /** The fee terms billing uses for the client today (T-2507). Fee roles only. */
  @ApiPropertyOptional({ type: BillingTermsResponse, nullable: true })
  billingTerms?: BillingTermsResponse | null;

  /** Days after the invoice date the client's invoices fall due; null = the agency default (T-2466). Every role that reads the requirement sees it, as the fallback of its payment days (T-2477, D-22475). */
  @ApiPropertyOptional({ type: 'integer', nullable: true })
  creditDays?: number | null;
}

/** Candidates of one requirement by outcome (T-2466, D-22466), counted in the caller's submission scope. */
export class RequirementPositionCounts {
  /** Every live submission on the requirement. */
  @ApiProperty()
  aligned: number;

  /** Live submissions now at Selected. */
  @ApiProperty()
  selected: number;

  /** Live submissions now at Dropped. */
  @ApiProperty()
  rejected: number;

  /** Live submissions now at Joined. */
  @ApiProperty()
  joined: number;
}

/** A staff member on an assignment: the assignee or who assigned them. */
export class AssigneeSummary {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ROLES })
  role: Role;
}

export class RequirementAssignmentResponse {
  @ApiProperty({ type: AssigneeSummary })
  user: AssigneeSummary;

  @ApiProperty({ type: AssigneeSummary })
  assignedBy: AssigneeSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  assignedAt: string;
}

/** A job opening, in the list and as the body of every write. */
export class RequirementResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code, shown as REQ-0001. */
  @ApiProperty()
  code: number;

  @ApiProperty()
  title: string;

  @ApiProperty()
  openings: number;

  @ApiProperty({ enum: REQUIREMENT_STATUSES })
  status: RequirementStatus;

  @ApiProperty({ enum: REQUIREMENT_PRIORITIES })
  priority: RequirementPriority;

  @ApiProperty({ enum: REQUIREMENT_FILLED_RULES })
  filledRule: RequirementFilledRule;

  @ApiProperty()
  autoReopen: boolean;

  /** True while the rule, not a person, set the current status (D-162). Only then may it reopen the job. */
  @ApiProperty()
  autoStatus: boolean;

  /** True when every active vendor sees this job in the portal; false = only the vendors it is shared with (D-210). */
  @ApiProperty()
  publishedToVendors: boolean;

  /** True while the job has a public apply link (T-1739, FLOW-018). The page itself is live only while the job is open and approved. */
  @ApiProperty()
  publishedOnWebsite: boolean;

  /** `/apply/<token>`, only for Owner and Manager; null for everyone else and when not published. */
  @ApiProperty({ type: String, nullable: true, example: '/apply/abc' })
  applyPath: string | null;

  /** Approval before release (D-234): only an approved requirement can be published to vendors or take submissions. */
  @ApiProperty({ enum: REQUIREMENT_APPROVAL_STATUSES })
  approvalStatus: RequirementApprovalStatus;

  /** True while it waits for approval and the caller is the one who asked: only an Owner may decide their own request (D-235). */
  @ApiProperty()
  approvalAskedByMe: boolean;

  /** The reason of the latest rejection; null in every other state. */
  @ApiProperty({ type: String, nullable: true })
  approvalNote: string | null;

  /** Candidates at Joined on this requirement; the job counts as filled at `openings`. */
  @ApiProperty()
  joinedCount: number;

  /**
   * Aligned, selected, rejected and joined candidates (T-2466, D-22466), in the caller's submission scope. Only the list
   * and `GET /requirements/:id` carry it; the body of a write leaves it out.
   */
  @ApiPropertyOptional({ type: RequirementPositionCounts })
  counts?: RequirementPositionCounts;

  @ApiProperty({ type: String, nullable: true })
  location: string | null;

  @ApiProperty({ type: String, nullable: true })
  description: string | null;

  /**
   * This opening's fee in paise; `null` means the client's fee applies (D-012). Present only for
   * `REQUIREMENT_FEE_ROLES` (Owner, Manager, Accounts, D-022, T-1730): for a Recruiter the key is absent, not
   * `null`.
   */
  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    description:
      "This opening's fee in paise; null means the client's fee applies. Only for the Owner, Managers and Accounts; absent for other roles.",
  })
  feePaise?: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  experienceMinYears: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  experienceMaxYears: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  salaryMinPaise: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  salaryMaxPaise: number | null;

  /** What the salary range means (T-2054). */
  @ApiProperty({ enum: REQUIREMENT_SALARY_BASES })
  salaryBasis: RequirementSalaryBasis;

  /** True when vendors and the public job page see the client's name (T-2054, D-2151). */
  @ApiProperty()
  showClientName: boolean;

  @ApiProperty({ type: String, nullable: true })
  qualification: string | null;

  @ApiProperty({ type: 'integer', nullable: true })
  ageMin: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  ageMax: number | null;

  @ApiProperty({ enum: REQUIREMENT_GENDERS })
  gender: RequirementGender;

  @ApiProperty({ type: String, nullable: true })
  industry: string | null;

  /** Fee as a percent of CTC in basis points (1200 = 12%). Fee roles only; absent for others. */
  @ApiPropertyOptional({ type: 'integer', nullable: true })
  feePercentBp?: number | null;

  /** Days a replacement is promised for; also the deadline of a new replacement case (T-1746). Every role that reads the requirement sees it (T-2477, D-22475); only fee roles set it. */
  @ApiPropertyOptional({ type: 'integer', nullable: true })
  replacementDays?: number | null;

  /** What the JD's percent and slabs are taken of (T-2151, D-2451); null = the client's basis. Fee roles only. */
  @ApiPropertyOptional({ enum: REQUIREMENT_SALARY_BASES, nullable: true })
  feeCtcBasis?: RequirementSalaryBasis | null;

  /** The JD's salary slabs on the annual CTC; null = none. Fee roles only. */
  @ApiPropertyOptional({ type: [FeeSlabBody], nullable: true })
  feeSlabs?: FeeSlabBody[] | null;

  /** Days after the invoice date the JD's invoice is due; null = the client's credit days. Every role that reads the requirement sees it (T-2477, D-22475); only fee roles set it, and the fee stays with fee roles. */
  @ApiPropertyOptional({ type: 'integer', nullable: true })
  paymentTermsDays?: number | null;

  /**
   * Approval of the fee override (`feePaise`, `feePercentBp`, `feeCtcBasis`, `feeSlabs`, `paymentTermsDays`; D-2451).
   * Only an approved override prices a joining. Fee roles only.
   */
  @ApiPropertyOptional({ enum: REQUIREMENT_COMMERCIAL_STATUSES })
  commercialStatus?: RequirementCommercialStatus;

  /**
   * Where the job's own fee terms stand for billing (T-2508, D-22508f). Only `IN_FORCE` ones are charged; in every other
   * state the fee of the client (`client.billingTerms`) is. Fee roles only.
   */
  @ApiPropertyOptional({ enum: REQUIREMENT_OVERRIDE_STATES })
  overrideState?: RequirementOverrideState;

  /** The payment days an invoice for this job uses (T-2508). For the roles that read `paymentTermsDays`. */
  @ApiPropertyOptional({ type: RequirementPaymentTermsResponse })
  paymentTerms?: RequirementPaymentTermsResponse;

  /** The reason of the latest rejection of the fee override; null otherwise. Fee roles only. */
  @ApiPropertyOptional({ type: String, nullable: true })
  commercialNote?: string | null;

  /** The JD file (T-2151, FLOW-012); null when none was uploaded. */
  @ApiProperty({ type: RequirementJdFileResponse, nullable: true })
  jdFile: RequirementJdFileResponse | null;

  @ApiProperty({ type: RequirementFeeClientSummary })
  client: RequirementFeeClientSummary;

  /** Oldest first. A requirement has at most `MAX_ASSIGNEES` (50). */
  @ApiProperty({ type: [RequirementAssignmentResponse] })
  assignments: RequirementAssignmentResponse[];

  /** When the opening was added; its age counts from here. */
  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;

  @ApiProperty({
    type: AssigneeSummary,
    nullable: true,
    description:
      'Who archived it (T-461). Null while active, and for requirements archived before it was recorded.',
  })
  archivedBy: AssigneeSummary | null;

  /** Values of the job's custom fields the caller's role may see (T-2422, D-22407), field id to value. */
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
}

export class RequirementPage implements Page<RequirementResponse> {
  @ApiProperty({ type: [RequirementResponse] })
  items: RequirementResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
