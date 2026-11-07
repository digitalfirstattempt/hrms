import {
  SUPPORT_REQUEST_CATEGORIES,
  SUPPORT_REQUEST_STATUSES,
  type Page,
  type SupportRequestCategory,
  type SupportRequestStatus,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

export class SupportPerson {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

export class SupportAgency {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: 'integer' })
  code: number;

  @ApiProperty()
  name: string;
}

/**
 * One step of the history, oldest first. The agency sees its own people by name and the platform side as a
 * team (`by` null, `assignedTo` null, `assignmentChanged` true); the platform sees every name.
 */
export class SupportStepResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Null on the first step, when the request was raised. */
  @ApiProperty({ enum: SUPPORT_REQUEST_STATUSES, nullable: true })
  fromStatus: SupportRequestStatus | null;

  @ApiProperty({ enum: SUPPORT_REQUEST_STATUSES })
  toStatus: SupportRequestStatus;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  at: string;

  @ApiProperty()
  byAgency: boolean;

  @ApiProperty({ type: SupportPerson, nullable: true })
  by: SupportPerson | null;

  /** True when this step gave the request to someone, took it back or changed the person. */
  @ApiProperty()
  assignmentChanged: boolean;

  /** Who the request went to; platform view only. */
  @ApiProperty({ type: SupportPerson, nullable: true })
  assignedTo: SupportPerson | null;
}

/** A file on a request (T-1542, D-846). Never the storage key or the uploader's name. */
export class SupportEvidenceResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  fileName: string;

  @ApiProperty()
  mimeType: string;

  @ApiProperty({ type: 'integer' })
  sizeBytes: number;

  @ApiProperty({ type: String, format: 'date-time' })
  uploadedAt: string;

  /** True when the agency's own person added it, false for the platform. */
  @ApiProperty()
  byAgency: boolean;
}

/** A support request (T-828, D-700). */
export class SupportRequestResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: 'integer' })
  code: number;

  @ApiProperty({ enum: SUPPORT_REQUEST_CATEGORIES })
  category: SupportRequestCategory;

  @ApiProperty({ enum: SUPPORT_REQUEST_STATUSES })
  status: SupportRequestStatus;

  @ApiProperty()
  subject: string;

  @ApiProperty()
  description: string;

  @ApiProperty({ type: SupportAgency })
  agency: SupportAgency;

  @ApiProperty({ type: SupportPerson })
  raisedBy: SupportPerson;

  /** True while someone on the platform side has it. */
  @ApiProperty()
  assigned: boolean;

  /** The platform operator who has it; platform view only, null for the agency. */
  @ApiProperty({ type: SupportPerson, nullable: true })
  assignedTo: SupportPerson | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, nullable: true })
  resolutionNote: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  resolvedAt: string | null;

  @ApiProperty({ type: [SupportStepResponse] })
  steps: SupportStepResponse[];

  /** Files on the request, oldest first (T-1542). */
  @ApiProperty({ type: [SupportEvidenceResponse] })
  evidence: SupportEvidenceResponse[];

  /**
   * Whether this caller may act on it now: for the agency, withdraw it (live request, the Owner or the person who raised
   * it); for the platform, take, assign and end it (live request).
   */
  @ApiProperty()
  canAct: boolean;
}

export class SupportRequestPage implements Page<SupportRequestResponse> {
  @ApiProperty({ type: [SupportRequestResponse] })
  items: SupportRequestResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** What the signed-in person may do on the support desk; tells the web which views to offer. */
export class SupportAccessResponse {
  /** May raise and read the agency's own requests. */
  @ApiProperty()
  agency: boolean;

  /** May work every agency's requests (platform operator). */
  @ApiProperty()
  platform: boolean;
}
