import {
  VENDOR_REGISTRATION_LINK_STATES,
  type Page,
  type VendorRegistrationLinkState,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';
import { VendorAgreementTermsResponse } from '../../vendors/dto/vendor-agreement-terms.dto.js';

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
    description:
      'Secret token of the link. Shown once; open /vendor-register/<token>.',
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

/** What a vendor sees when it opens a valid link: the agency name and the agreement it accepts on the form. */
export class PublicVendorRegistrationLinkResponse {
  @ApiProperty()
  agencyName: string;

  /** The vendor agreement in force, read and ticked on the form (T-1702, D-2201). */
  @ApiProperty({ type: VendorAgreementTermsResponse })
  agreement: VendorAgreementTermsResponse;

  @ApiProperty({ format: 'date-time' })
  expiresAt: string;
}

export class PublicVendorRegistrationReceiptResponse {
  /** The reference to quote to staff, `VEN-0001`. */
  @ApiProperty()
  reference: string;
}

/** The agency's always-on public registration page as staff see it (T-2049, D-2141). */
export class VendorPublicRegistrationPageResponse {
  /** False when the Owner turned the page off (`vendors.publicRegistration`); the link then answers 404. */
  @ApiProperty()
  enabled: boolean;

  /**
   * True once the Owner has made the page's link. Only its hash is stored (T-2090, D-2200), so the link itself is shown
   * once, in the answer to `POST /vendor-registration/public-page/link`.
   */
  @ApiProperty()
  hasLink: boolean;
}

/** A freshly made public page link (T-2090, D-2200): the only time the token is shown. */
export class CreatedVendorPublicRegistrationPageResponse extends VendorPublicRegistrationPageResponse {
  /** The token in the page's link, 43 base64url characters. It never expires; a newer link replaces it. */
  @ApiProperty()
  token: string;

  /** The web path of the page, `/vendor-join/<token>`. */
  @ApiProperty({ example: '/vendor-join/abc' })
  path: string;
}

/** What the public page shows before the form (T-2049): the agency's name and the agreement (T-1702, D-2201). */
export class PublicVendorRegistrationAgencyResponse {
  @ApiProperty()
  agencyName: string;

  @ApiProperty({ type: VendorAgreementTermsResponse })
  agreement: VendorAgreementTermsResponse;
}
