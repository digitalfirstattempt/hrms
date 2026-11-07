import {
  AGENCY_REGISTRATION_STATUSES,
  type AgencyRegistrationStatus,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** The one answer of every public signup call: it never says whether the email was known. */
export class PublicRegistrationReceiptResponse {
  @ApiProperty()
  message: string;
}

/** The answer to a verified link. */
export class PublicVerifiedResponse {
  @ApiProperty()
  agencyName: string;

  @ApiProperty({ enum: AGENCY_REGISTRATION_STATUSES })
  status: AgencyRegistrationStatus;
}

export class RegistrationPerson {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

export class RegistrationAgency {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;
}

/** A registration as the platform Owner sees it. No password, no token. */
export class AgencyRegistrationResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  agencyName: string;

  @ApiProperty()
  ownerName: string;

  @ApiProperty()
  email: string;

  @ApiProperty({ type: String, nullable: true })
  phone: string | null;

  @ApiProperty({ enum: AGENCY_REGISTRATION_STATUSES })
  status: AgencyRegistrationStatus;

  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  verifiedAt: string | null;

  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  decidedAt: string | null;

  @ApiProperty({ type: RegistrationPerson, nullable: true })
  decidedBy: RegistrationPerson | null;

  @ApiProperty({ type: String, nullable: true })
  rejectionReason: string | null;

  /** The workspace the approval created. */
  @ApiProperty({ type: RegistrationAgency, nullable: true })
  agency: RegistrationAgency | null;

  @ApiProperty({ format: 'date-time' })
  createdAt: string;
}

export class AgencyRegistrationPage implements Page<AgencyRegistrationResponse> {
  @ApiProperty({ type: [AgencyRegistrationResponse] })
  items: AgencyRegistrationResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** Requests waiting for a decision (email verified), whatever the filter. */
  @ApiProperty()
  waitingCount: number;
}
