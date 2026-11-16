import {
  VENDOR_REGISTRATION_LINK_STATES,
  type Page,
  type VendorRegistrationLinkState,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

/** A registration link as staff see it. The token is never here after creation (only a hash is stored). */
export class VendorRegistrationLinkResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: String, nullable: true })
  label: string | null;

  @ApiProperty({ enum: VENDOR_REGISTRATION_LINK_STATES })
  state: VendorRegistrationLinkState;

  @ApiProperty({ format: 'date-time' })
  expiresAt: string;

  @ApiProperty({ format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: PersonSummary })
  createdBy: PersonSummary;

  /** Manages the vendors that register through it. */
  @ApiProperty({ type: PersonSummary })
  owner: PersonSummary;

  /** Vendors that registered through the link. */
  @ApiProperty({ type: 'integer' })
  vendorsCount: number;
}

/** The answer to creating a link: the only time the token is shown. */
export class CreatedVendorRegistrationLinkResponse extends VendorRegistrationLinkResponse {
  @ApiProperty({
    description: 'Secret token of the link. Shown once; open /vendor-register/<token>.',
  })
  token: string;
}

export class VendorRegistrationLinkPage implements Page<VendorRegistrationLinkResponse> {
  @ApiProperty({ type: [VendorRegistrationLinkResponse] })
  items: VendorRegistrationLinkResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** What a vendor sees when it opens a valid link: the agency name only. */
export class PublicVendorRegistrationLinkResponse {
  @ApiProperty()
  agencyName: string;

  @ApiProperty({ format: 'date-time' })
  expiresAt: string;
}

export class PublicVendorRegistrationReceiptResponse {
  /** The reference to quote to staff, `VEN-0001`. */
  @ApiProperty()
  reference: string;
}
