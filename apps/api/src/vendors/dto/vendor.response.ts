import {
  VENDOR_REGISTRATION_SOURCES,
  VENDOR_TYPES,
  VENDOR_VERIFICATION_STATUSES,
  type VendorRegistrationSource,
  type VendorType,
  type VendorVerificationStatus,
  VENDOR_PAYOUT_KINDS,
  VENDOR_SPECIALTIES,
  VENDOR_STATUSES,
  type Page,
  type VendorPayoutKind,
  type VendorSpecialty,
  type VendorStatus,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import {
  VENDOR_AGREEMENT_STATES,
  type CustomFieldValue,
  type VendorAgreementState,
} from '@fa/shared';
import { PersonSummary } from '../../common/person-summary.response.js';
import {
  AGREEMENT_MIME_TYPES,
  type AgreementMimeType,
} from '../agreement-file.js';

/** A vendor's portal login: who signs in, never the password. */
export class VendorLoginSummary {
  @ApiProperty()
  email: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

/** Why a suspended vendor is suspended: the reason, who and when (T-854, D-168). */
export class VendorSuspensionSummary {
  @ApiProperty()
  reason: string;

  /** The status a reinstate returns the vendor to. */
  @ApiProperty({ enum: VENDOR_STATUSES })
  previousStatus: VendorStatus;

  @ApiProperty({ type: PersonSummary })
  by: PersonSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  at: string;
}

/** A vendor's signed agreement. The file itself is `GET /vendors/:id/agreement`. */
export class VendorAgreementResponse {
  /** The name the file was uploaded with. */
  @ApiProperty()
  fileName: string;

  @ApiProperty({ enum: AGREEMENT_MIME_TYPES })
  mimeType: AgreementMimeType;

  @ApiProperty()
  sizeBytes: number;

  @ApiProperty({ type: String, format: 'date-time' })
  uploadedAt: string;
}

export class VendorWorkingLocationResponse {
  @ApiProperty()
  city: string;

  @ApiProperty()
  state: string;
}

/** A vendor (partner agency), in the list and as the body of get, create, update, archive and login writes. */
export class VendorResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code; show it as `VEN-0001`. */
  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;

  @ApiProperty()
  city: string;

  @ApiProperty()
  contactName: string;

  /** 10 digits (D-025). */
  @ApiProperty({ example: '9876543210' })
  contactPhone: string;

  @ApiProperty({ type: String, nullable: true })
  contactEmail: string | null;

  @ApiProperty({ type: String, nullable: true })
  gstin: string | null;

  /** A free-text note about the payout; the computed terms are the four fields below. */
  @ApiProperty({ type: String, nullable: true })
  payoutTerms: string | null;

  /** How the vendor is paid per placement (T-702, D-100); null = no terms agreed, so no payout is raised. */
  @ApiProperty({ enum: VENDOR_PAYOUT_KINDS, nullable: true })
  payoutKind: VendorPayoutKind | null;

  /** The percentage of CTC in basis points (833 = 8.33%); set for `PERCENT_OF_CTC`. */
  @ApiProperty({ type: 'integer', nullable: true })
  payoutBasisPoints: number | null;

  /** The flat amount in paise; set for `FLAT`. */
  @ApiProperty({ type: 'integer', nullable: true })
  payoutFlatPaise: number | null;

  /** Days after the joining date that a payout falls due. */
  @ApiProperty({ type: 'integer', nullable: true })
  payoutDays: number | null;

  /** What is owed to this vendor: the sum of its `DUE` payouts, integer paise. */
  @ApiProperty({ type: 'integer' })
  payoutDuePaise: number;

  /** How many payouts are `DUE`. */
  @ApiProperty({ type: 'integer' })
  payoutDueCount: number;

  /** The sum of its `PAID` payouts, integer paise. */
  @ApiProperty({ type: 'integer' })
  payoutPaidPaise: number;

  /** Days after joining within which the vendor replaces a candidate who leaves; null = not agreed. */
  @ApiProperty({ type: 'integer', nullable: true })
  replacementDays: number | null;

  /** What the vendor sources best (T-876, D-213); empty = not stated. */
  @ApiProperty({ enum: VENDOR_SPECIALTIES, isArray: true })
  specialties: VendorSpecialty[];

  /** Cities the vendor hires in; empty = not stated. */
  @ApiProperty({ type: [String] })
  preferredCities: string[];

  /** Candidates a month the vendor says it can source; null = not stated. */
  @ApiProperty({ type: 'integer', nullable: true })
  sourcingCapacity: number | null;

  /** Most jobs the vendor may have open submissions on at once (T-880, D-246); null = no limit. */
  @ApiProperty({ type: 'integer', nullable: true })
  maxActiveJobs: number | null;

  /** Most open submissions the vendor may hold on one job; null = no limit. */
  @ApiProperty({ type: 'integer', nullable: true })
  maxOpenPerJob: number | null;

  /** How many of its four documents are due for re-verification or expired today (T-885, D-249). */
  @ApiProperty({ type: 'integer' })
  documentsDueCount: number;

  /** How many of its document requests have a file waiting for staff's review (status Submitted; T-1011, D-571). */
  @ApiProperty({ type: 'integer' })
  filesWaitingCount: number;

  /** The signed agreement (PDF), or null when none is uploaded. */
  @ApiProperty({ type: VendorAgreementResponse, nullable: true })
  agreement: VendorAgreementResponse | null;

  @ApiProperty({ enum: VENDOR_STATUSES })
  status: VendorStatus;

  /** Freelancer or staffing agency (T-846, D-294). */
  @ApiProperty({ enum: VENDOR_TYPES })
  vendorType: VendorType;

  @ApiProperty({ enum: VENDOR_REGISTRATION_SOURCES })
  registrationSource: VendorRegistrationSource;

  /** Second mobile, 10 digits (T-1905). */
  @ApiProperty({ type: String, nullable: true })
  alternatePhone: string | null;

  @ApiProperty({ type: String, nullable: true })
  registeredAddress: string | null;

  /** Base state; the base city is `city` (T-1905). */
  @ApiProperty({ type: String, nullable: true })
  baseState: string | null;

  @ApiProperty({ type: String, nullable: true })
  basePin: string | null;

  /** Cities and states the vendor works in, sorted by city. */
  @ApiProperty({ type: [VendorWorkingLocationResponse] })
  workingLocations: VendorWorkingLocationResponse[];

  /**
   * Values of the agency's custom vendor fields, field id to value (T-2423, D-22407); the ones hidden from the caller's
   * role are left out. Staff responses only: the vendor portal never carries it.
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

  /** Onboarding review stage (T-846, D-295); only `APPROVED` vendors may be given jobs. */
  @ApiProperty({ enum: VENDOR_VERIFICATION_STATUSES })
  verificationStatus: VendorVerificationStatus;

  /** Where the vendor stands on the agreement in force (T-1742): Active, Acceptance pending or Re-acceptance pending. */
  @ApiProperty({ enum: VENDOR_AGREEMENT_STATES })
  agreementState: VendorAgreementState;

  /** The current suspension, or null unless `status` is `SUSPENDED` (T-854, D-168). */
  @ApiProperty({ type: VendorSuspensionSummary, nullable: true })
  suspension: VendorSuspensionSummary | null;

  /** The staff member who manages this vendor. */
  @ApiProperty({ type: PersonSummary })
  owner: PersonSummary;

  /** The internal recruiter this vendor is mapped to (T-1902, D-1735), or null. */
  @ApiProperty({ type: PersonSummary, nullable: true })
  recruiter: PersonSummary | null;

  /** Candidates this vendor submitted that are not archived. */
  @ApiProperty({ type: 'integer' })
  candidatesCount: number;

  /** The portal login, or null when the vendor has none yet. */
  @ApiProperty({ type: VendorLoginSummary, nullable: true })
  login: VendorLoginSummary | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;
}

export class VendorPage implements Page<VendorResponse> {
  @ApiProperty({ type: [VendorResponse] })
  items: VendorResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
