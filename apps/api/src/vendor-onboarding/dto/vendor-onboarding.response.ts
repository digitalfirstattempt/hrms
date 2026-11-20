import {
  VENDOR_ONBOARDING_EVENT_KINDS,
  VENDOR_ONBOARDING_EVENT_SOURCES,
  VENDOR_ONBOARDING_STATES,
  VENDOR_STATUSES,
  VENDOR_STEP_STATUSES,
  VENDOR_TYPES,
  VENDOR_VERIFICATION_STEPS,
  type Page,
  type VendorOnboardingEventKind,
  type VendorOnboardingEventSource,
  type VendorOnboardingState,
  type VendorStatus,
  type VendorStepStatus,
  type VendorType,
  type VendorVerificationStep,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** One tracker row: a vendor, or an open add-vendor draft that is not a vendor yet. */
export class VendorOnboardingItem {
  @ApiProperty({
    enum: ['VENDOR', 'DRAFT'],
    description: 'A DRAFT row has no vendor: `id` is the draft id.',
  })
  kind: 'VENDOR' | 'DRAFT';

  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'The number of the code VEN-0001; null for a draft.',
  })
  code: number | null;

  @ApiProperty({
    description:
      'The agency name; "Untitled draft" for a draft with no name typed.',
  })
  name: string;

  @ApiProperty({ type: String, nullable: true })
  city: string | null;

  @ApiProperty({
    enum: VENDOR_TYPES,
    nullable: true,
    description: 'Null for a draft that has not chosen one.',
  })
  vendorType: VendorType | null;

  @ApiProperty({ enum: VENDOR_ONBOARDING_STATES })
  state: VendorOnboardingState;

  /** The staff member who manages the vendor, or who started the draft. */
  @ApiProperty()
  ownerName: string;

  @ApiProperty({
    enum: VENDOR_STATUSES,
    nullable: true,
    description:
      "The vendor's own status (active, on hold, inactive, suspended); null for a draft. An approved review does not mean an active vendor.",
  })
  vendorStatus: VendorStatus | null;

  @ApiProperty({
    description:
      'Document requests waiting on the vendor: asked for and not sent, or sent back for correction. 0 for a draft.',
  })
  waitingOnVendor: number;

  @ApiProperty({
    description:
      "A draft the vendor saved itself on the agency's public registration page (T-2150a): staff cannot open it in the add-vendor wizard; the vendor finishes it. False for every other row.",
  })
  savedByVendor: boolean;

  @ApiProperty({
    format: 'date-time',
    description: 'When the vendor was added, or the draft started.',
  })
  startedAt: string;
}

export class VendorOnboardingStateCount {
  @ApiProperty({ enum: VENDOR_ONBOARDING_STATES })
  state: VendorOnboardingState;

  @ApiProperty()
  count: number;
}

export class VendorOnboardingPage implements Page<VendorOnboardingItem> {
  @ApiProperty({ type: [VendorOnboardingItem] })
  items: VendorOnboardingItem[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** Every state, with its count over the search and the caller's scope (the state filter is not applied). */
  @ApiProperty({ type: [VendorOnboardingStateCount] })
  counts: VendorOnboardingStateCount[];
}

export class VendorOnboardingStep {
  @ApiProperty({ enum: VENDOR_VERIFICATION_STEPS })
  step: VendorVerificationStep;

  @ApiProperty({ enum: VENDOR_STEP_STATUSES })
  status: VendorStepStatus;
}

export class VendorOnboardingOpenRequests {
  @ApiProperty({ description: 'Asked for, not sent yet.' })
  requested: number;

  @ApiProperty({ description: 'Sent, waiting for staff to review.' })
  submitted: number;

  @ApiProperty({
    description: 'Sent and sent back: waiting for a corrected file.',
  })
  correctionNeeded: number;
}

/** One vendor's onboarding progress. */
export class VendorOnboardingDetail {
  @ApiProperty({ format: 'uuid' })
  vendorId: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;

  @ApiProperty()
  city: string;

  @ApiProperty({ enum: VENDOR_TYPES })
  vendorType: VendorType;

  @ApiProperty({ enum: VENDOR_ONBOARDING_STATES })
  state: VendorOnboardingState;

  @ApiProperty()
  ownerName: string;

  @ApiProperty({ enum: VENDOR_STATUSES })
  vendorStatus: VendorStatus;

  @ApiProperty()
  archived: boolean;

  @ApiProperty({
    format: 'date-time',
    description:
      'When the add-vendor draft was started, or the vendor was added when there was no draft.',
  })
  startedAt: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'When the review opened: the first Submitted log row, else when the vendor was added. Null while a self-registered vendor has not submitted for approval (T-2067, D-2290).',
  })
  submittedAt: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    format: 'date-time',
    description:
      'When the review was approved or rejected; null while it is open.',
  })
  decidedAt: string | null;

  @ApiProperty({
    type: [VendorOnboardingStep],
    description: 'The three checks, in order.',
  })
  steps: VendorOnboardingStep[];

  @ApiProperty({ type: VendorOnboardingOpenRequests })
  openRequests: VendorOnboardingOpenRequests;
}

/** One line of a vendor's timeline, read from the records that already log the onboarding. */
export class VendorOnboardingEvent {
  @ApiProperty({ description: 'The id of the source record.' })
  id: string;

  @ApiProperty({ enum: VENDOR_ONBOARDING_EVENT_SOURCES })
  source: VendorOnboardingEventSource;

  @ApiProperty({ enum: VENDOR_ONBOARDING_EVENT_KINDS })
  kind: VendorOnboardingEventKind;

  @ApiProperty({ format: 'date-time' })
  at: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The review step or the document the line is about.',
  })
  subject: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The reason or comment written with it.',
  })
  note: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Who did it; null when the vendor did.',
  })
  actorName: string | null;
}

export class VendorOnboardingEventPage implements Page<VendorOnboardingEvent> {
  @ApiProperty({ type: [VendorOnboardingEvent] })
  items: VendorOnboardingEvent[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
