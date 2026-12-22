import {
  CLIENT_ONBOARDING_DOCUMENT_KINDS,
  CLIENT_ONBOARDING_STATUSES,
  type ClientOnboardingDocumentKind,
  type ClientOnboardingStatus,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { INVITE_STATES, type InviteState } from './staff.dto.js';

export class OnboardingPerson {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** A link as staff see it. The token is never here (only the hash is stored). */
export class OnboardingInviteResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: String, nullable: true })
  companyHint: string | null;

  @ApiProperty({ enum: INVITE_STATES })
  state: InviteState;

  @ApiProperty({ format: 'date-time' })
  expiresAt: string;

  @ApiProperty({ format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: OnboardingPerson })
  createdBy: OnboardingPerson;

  /** The submission the link produced, once it has one. */
  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  submissionId: string | null;
}

/** The answer to creating a link: the only time the token is shown. */
export class CreatedOnboardingInviteResponse extends OnboardingInviteResponse {
  /** The secret part of the link: `<web origin>/onboard/<token>`. Shown once. */
  @ApiProperty()
  token: string;

  /** The address the link was emailed to; null when none was asked for or the send failed. */
  @ApiProperty({ type: String, nullable: true })
  emailedTo: string | null;

  /** Why the email did not go out (the link itself was still made); null otherwise. */
  @ApiProperty({ type: String, nullable: true })
  emailError: string | null;
}

export class OnboardingInvitePage implements Page<OnboardingInviteResponse> {
  @ApiProperty({ type: [OnboardingInviteResponse] })
  items: OnboardingInviteResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class OnboardingContactResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ type: String, nullable: true })
  designation: string | null;

  @ApiProperty({ type: String, nullable: true })
  email: string | null;

  @ApiProperty({ type: String, nullable: true })
  phone: string | null;

  @ApiProperty()
  isPrimary: boolean;
}

export class OnboardingDocumentResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: CLIENT_ONBOARDING_DOCUMENT_KINDS })
  kind: ClientOnboardingDocumentKind;

  @ApiProperty()
  fileName: string;

  @ApiProperty()
  mimeType: string;

  @ApiProperty()
  sizeBytes: number;

  @ApiProperty({ format: 'date-time' })
  uploadedAt: string;
}

/** A submission in the list. */
export class OnboardingSubmissionSummary {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code; show it as `ONB-0001`. */
  @ApiProperty()
  code: number;

  @ApiProperty({ enum: CLIENT_ONBOARDING_STATUSES })
  status: ClientOnboardingStatus;

  @ApiProperty()
  companyName: string;

  @ApiProperty({ type: String, nullable: true })
  city: string | null;

  @ApiProperty({ type: String, nullable: true })
  primaryContactName: string | null;

  @ApiProperty()
  documentCount: number;

  @ApiProperty({ format: 'date-time' })
  submittedAt: string;
}

export class OnboardingSubmissionPage implements Page<OnboardingSubmissionSummary> {
  @ApiProperty({ type: [OnboardingSubmissionSummary] })
  items: OnboardingSubmissionSummary[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** What matched an existing client (T-830e, D-580). */
export const ONBOARDING_MATCH_FIELDS = ['GSTIN', 'NAME'] as const;
export type OnboardingMatchField = (typeof ONBOARDING_MATCH_FIELDS)[number];

/** An existing client in the caller's scope that shares a GSTIN or company name with a submission. */
export class OnboardingClientMatch {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code; show it as `CLI-0001`. */
  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;

  @ApiProperty({ type: String, nullable: true })
  gstin: string | null;

  @ApiProperty({ enum: ONBOARDING_MATCH_FIELDS, isArray: true })
  matchedOn: OnboardingMatchField[];

  /** An archived client still matches, and is marked. */
  @ApiProperty()
  archived: boolean;
}

/** One submission with everything the client sent. */
export class OnboardingSubmissionResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty({ enum: CLIENT_ONBOARDING_STATUSES })
  status: ClientOnboardingStatus;

  @ApiProperty()
  companyName: string;

  @ApiProperty({ type: String, nullable: true })
  industry: string | null;

  @ApiProperty({ type: String, nullable: true })
  gstin: string | null;

  @ApiProperty({ type: String, nullable: true })
  address: string | null;

  @ApiProperty({ type: String, nullable: true })
  city: string | null;

  @ApiProperty({ type: String, nullable: true })
  state: string | null;

  @ApiProperty({ type: [OnboardingContactResponse] })
  contacts: OnboardingContactResponse[];

  @ApiProperty({ type: [OnboardingDocumentResponse] })
  documents: OnboardingDocumentResponse[];

  /**
   * Existing clients, in the caller's client scope only, with the same GSTIN or company name
   * (T-830e, D-580). A warning for staff, never a block. Empty once the submission is decided.
   */
  @ApiProperty({ type: [OnboardingClientMatch] })
  matches: OnboardingClientMatch[];

  /** True when more clients matched than `matches` holds (at most 10 are listed). */
  @ApiProperty()
  matchesTruncated: boolean;

  @ApiProperty({ format: 'date-time' })
  submittedAt: string;

  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  decidedAt: string | null;

  @ApiProperty({ type: OnboardingPerson, nullable: true })
  decidedBy: OnboardingPerson | null;

  @ApiProperty({ type: String, nullable: true })
  rejectionReason: string | null;

  /** The client created from it, once approved. */
  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  clientId: string | null;
}

/** What the open link tells the client: a greeting and the state of their form. Nothing else. */
export class PublicOnboardingLinkResponse {
  /** The agency that sent the link (T-2508). */
  @ApiProperty()
  agencyName: string;

  @ApiProperty({ type: String, nullable: true })
  companyHint: string | null;

  @ApiProperty({ format: 'date-time' })
  expiresAt: string;

  /** True once the details are in; documents can still be added until staff decide. */
  @ApiProperty()
  submitted: boolean;

  /** Documents already sent, so a returning client does not send them twice. */
  @ApiProperty()
  documentCount: number;

  @ApiProperty()
  maxDocuments: number;
}

export class PublicOnboardingReceiptResponse {
  /** The reference to quote to staff, `ONB-0001`. */
  @ApiProperty()
  reference: string;
}

export class PublicOnboardingDocumentResponse {
  @ApiProperty({ enum: CLIENT_ONBOARDING_DOCUMENT_KINDS })
  kind: ClientOnboardingDocumentKind;

  @ApiProperty()
  fileName: string;

  @ApiProperty()
  sizeBytes: number;
}
