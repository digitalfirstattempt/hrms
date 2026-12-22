import { ApiProperty } from '@nestjs/swagger';
import {
  VENDOR_IDENTITY_FIELDS,
  VENDOR_IDENTITY_SECRET_FIELDS,
  VENDOR_PORTAL_ONBOARDING_STATES,
  VENDOR_REGISTRATION_SOURCES,
  VENDOR_STEP_STATUSES,
  VENDOR_TYPES,
  VENDOR_VERIFICATION_EVENT_KINDS,
  VENDOR_VERIFICATION_STATUSES,
  VENDOR_VERIFICATION_STEPS,
  type Page,
  type VendorIdentityField,
  type VendorIdentitySecretField,
  type VendorPortalOnboardingState,
  type VendorRegistrationSource,
  type VendorStepStatus,
  type VendorType,
  type VendorVerificationEventKind,
  type VendorVerificationStatus,
  type VendorVerificationStep,
} from '@fa/shared';
import { PersonSummary } from '../../common/person-summary.response.js';

/**
 * A vendor's identity and bank details, masked (T-846, D-294). The five secret values carry their last four characters
 * only; `null` means not added. The full value is only ever in `RevealedVendorIdentityResponse`.
 */
export class VendorIdentityResponse {
  @ApiProperty({ type: String, nullable: true })
  aadhaar: string | null;

  @ApiProperty({ type: String, nullable: true })
  pan: string | null;

  @ApiProperty({ type: String, nullable: true })
  companyPan: string | null;

  @ApiProperty({ type: String, nullable: true })
  bankAccount: string | null;

  @ApiProperty({ type: String, nullable: true })
  gstin: string | null;

  /**
   * Which of the PAN, company PAN and bank account another vendor of the agency also holds (T-846d, D-936). Fields
   * only: never whose vendor, how many, or the value.
   */
  @ApiProperty({
    enum: VENDOR_IDENTITY_SECRET_FIELDS,
    isArray: true,
  })
  duplicates: VendorIdentitySecretField[];

  @ApiProperty({ type: String, nullable: true })
  authorizedPersonName: string | null;

  @ApiProperty({ type: String, nullable: true })
  bankName: string | null;

  @ApiProperty({ type: String, nullable: true })
  ifsc: string | null;

  @ApiProperty({ type: String, nullable: true })
  accountHolderName: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  updatedAt: string | null;
}

/**
 * The vendor's own identity, tax and bank details in the portal (T-2340, D-22340). The four numbers are masked (last 4)
 * and never sent in clear; `null` means not added. No GSTIN, no duplicates, no reveal: those are staff's.
 */
export class PortalIdentityResponse {
  @ApiProperty({ enum: VENDOR_TYPES })
  vendorType: VendorType;

  /** True while the vendor may change them: before Submit for approval, or while a correction is asked. */
  @ApiProperty()
  editable: boolean;

  /** Why they cannot be changed now; null when `editable`. */
  @ApiProperty({ type: String, nullable: true })
  lockedReason: string | null;

  @ApiProperty({ type: String, nullable: true })
  aadhaar: string | null;

  @ApiProperty({ type: String, nullable: true })
  pan: string | null;

  @ApiProperty({ type: String, nullable: true })
  companyPan: string | null;

  @ApiProperty({ type: String, nullable: true })
  bankAccount: string | null;

  @ApiProperty({ type: String, nullable: true })
  authorizedPersonName: string | null;

  @ApiProperty({ type: String, nullable: true })
  bankName: string | null;

  @ApiProperty({ type: String, nullable: true })
  ifsc: string | null;

  @ApiProperty({ type: String, nullable: true })
  accountHolderName: string | null;
}

/** One revealed value. Sent with `Cache-Control: no-store`; the reveal is logged. */
export class RevealedVendorIdentityResponse {
  @ApiProperty({ enum: VENDOR_IDENTITY_SECRET_FIELDS })
  field: VendorIdentitySecretField;

  @ApiProperty()
  value: string;
}

export class VendorVerificationStepResponse {
  @ApiProperty({ enum: VENDOR_VERIFICATION_STEPS })
  step: VendorVerificationStep;

  @ApiProperty({ enum: VENDOR_STEP_STATUSES })
  status: VendorStepStatus;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: PersonSummary, nullable: true })
  decidedBy: PersonSummary | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  decidedAt: string | null;

  /** The details this step needs that are not on file yet. */
  @ApiProperty({ enum: VENDOR_IDENTITY_FIELDS, isArray: true })
  missing: VendorIdentityField[];
}

/** Where a vendor stands in the onboarding review (T-846, D-295). */
export class VendorVerificationResponse {
  @ApiProperty({ enum: VENDOR_TYPES })
  vendorType: VendorType;

  @ApiProperty({ enum: VENDOR_REGISTRATION_SOURCES })
  registrationSource: VendorRegistrationSource;

  @ApiProperty({ enum: VENDOR_VERIFICATION_STATUSES })
  status: VendorVerificationStatus;

  @ApiProperty({ type: [VendorVerificationStepResponse] })
  steps: VendorVerificationStepResponse[];

  /** Whether the vendor can be approved now: in review, every step verified, no open document request, agreement accepted. */
  @ApiProperty()
  canApprove: boolean;

  /** Why a vendor in review cannot be approved yet; null when it can, or when it is not in review. */
  @ApiProperty({ type: String, nullable: true })
  approvalBlocker: string | null;
}

export class VendorVerificationEventResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: VENDOR_VERIFICATION_EVENT_KINDS })
  kind: VendorVerificationEventKind;

  @ApiProperty({ enum: VENDOR_VERIFICATION_STEPS, nullable: true })
  step: VendorVerificationStep | null;

  @ApiProperty({ enum: VENDOR_VERIFICATION_STATUSES, nullable: true })
  fromStatus: VendorVerificationStatus | null;

  @ApiProperty({ enum: VENDOR_VERIFICATION_STATUSES, nullable: true })
  toStatus: VendorVerificationStatus | null;

  @ApiProperty({ type: String, nullable: true })
  reason: string | null;

  /** Null when the vendor did it itself: its Submit for approval from the portal (T-2067, D-2290). */
  @ApiProperty({ type: PersonSummary, nullable: true })
  actor: PersonSummary | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class VendorVerificationEventPage implements Page<VendorVerificationEventResponse> {
  @ApiProperty({ type: [VendorVerificationEventResponse] })
  items: VendorVerificationEventResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** One document the vendor's type needs before it can submit for approval (T-2067, D-2290). */
export class PortalSubmissionDocument {
  @ApiProperty()
  label: string;

  /** True when a file for it is sent or accepted; false when it is missing or was sent back for correction. */
  @ApiProperty()
  ready: boolean;
}

/** The checks behind the portal's Submit for approval button (T-2067, D-2290). The API runs them again on submit. */
export class PortalSubmissionCheck {
  @ApiProperty({ type: [PortalSubmissionDocument] })
  documents: PortalSubmissionDocument[];

  /** The identity, tax and bank details of the vendor's type (T-2340, D-22340), each typed in (`ready`) or not. */
  @ApiProperty({ type: [PortalSubmissionDocument] })
  identity: PortalSubmissionDocument[];

  /** True when the vendor accepted the agreement version in force (D-1710). */
  @ApiProperty()
  agreementAccepted: boolean;

  /** Every document and identity detail ready and the agreement accepted. */
  @ApiProperty()
  canSubmit: boolean;
}

/** What a vendor sees of its own review in the portal (T-846): the stage and each step's result, no notes or staff. */
export class PortalVerificationStep {
  @ApiProperty({ enum: VENDOR_VERIFICATION_STEPS })
  step: VendorVerificationStep;

  @ApiProperty({ enum: VENDOR_STEP_STATUSES })
  status: VendorStepStatus;
}

export class PortalVerificationResponse {
  @ApiProperty({ enum: VENDOR_TYPES })
  vendorType: VendorType;

  @ApiProperty({ enum: VENDOR_VERIFICATION_STATUSES })
  status: VendorVerificationStatus;

  @ApiProperty({
    enum: VENDOR_PORTAL_ONBOARDING_STATES,
    description:
      "The vendor's own derived onboarding state (D-402), the one the staff tracker shows: Submitted, In verification, Correction asked, Approved or Rejected.",
  })
  onboardingState: VendorPortalOnboardingState;

  @ApiProperty({ type: [PortalVerificationStep] })
  steps: PortalVerificationStep[];

  /** What Submit for approval still needs; null once the vendor has submitted, or when it never had to (T-2067, D-2290). */
  @ApiProperty({ type: PortalSubmissionCheck, nullable: true })
  submission: PortalSubmissionCheck | null;
}
