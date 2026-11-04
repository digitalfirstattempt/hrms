import {
  CONSENT_PURPOSES,
  CONSENT_SOURCES,
  CONSENT_STATUSES,
  type ConsentPurpose,
  type ConsentSourceShown,
  type ConsentStatus,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

export class PrivacyPerson {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** The newest answer for one purpose; `status` is null when nobody has recorded one. */
export class ConsentCurrentResponse {
  @ApiProperty({ enum: CONSENT_PURPOSES })
  purpose: ConsentPurpose;

  @ApiProperty({ enum: CONSENT_STATUSES, nullable: true })
  status: ConsentStatus | null;

  @ApiProperty({
    enum: [...CONSENT_SOURCES, 'VENDOR'],
    nullable: true,
    description: '`VENDOR` when the answer is the vendor’s confirmation.',
  })
  source: ConsentSourceShown | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  since: string | null;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: PrivacyPerson, nullable: true })
  recordedBy: PrivacyPerson | null;
}

export class ConsentSummaryResponse {
  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'When a partner vendor confirmed the candidate agreed to be represented.',
  })
  vendorConsentAt: string | null;

  @ApiProperty({ type: [ConsentCurrentResponse] })
  purposes: ConsentCurrentResponse[];

  @ApiProperty()
  erased: boolean;
}

export class ConsentEventResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: CONSENT_PURPOSES })
  purpose: ConsentPurpose;

  @ApiProperty({ enum: CONSENT_STATUSES })
  status: ConsentStatus;

  @ApiProperty({ enum: CONSENT_SOURCES })
  source: ConsentSourceShown;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: PrivacyPerson })
  recordedBy: PrivacyPerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class ConsentEventPage implements Page<ConsentEventResponse> {
  @ApiProperty({ type: [ConsentEventResponse] })
  items: ConsentEventResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
