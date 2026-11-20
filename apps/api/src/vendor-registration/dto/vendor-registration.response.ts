import {
  VENDOR_REGISTRATION_LINK_STATES,
  type Page,
  type VendorRegistrationLinkState,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';
import { VendorAgreementTermsResponse } from '../../vendors/dto/vendor-agreement-terms.dto.js';
import { VendorRegistrationDraftData } from './vendor-registration.dto.js';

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

/** A vendor's saved registration as the vendor reads it back (T-2150, D-2430): the typed text and when the link stops. */
export class PublicVendorRegistrationDraftResponse {
  @ApiProperty({ type: VendorRegistrationDraftData })
  data: VendorRegistrationDraftData;

  /** When the resume link stops working; each save moves it on (7 days, never past the draft or the shared link). */
  @ApiProperty({ format: 'date-time' })
  expiresAt: string;
}

/** The first save: the resume token, shown only in this answer. Only its SHA-256 is stored. */
export class CreatedVendorRegistrationDraftResponse extends PublicVendorRegistrationDraftResponse {
  /** 43 base64url characters; the web puts it in the link's fragment, `#resume=<token>`. */
  @ApiProperty()
  token: string;
}

/**
 * The first save on the agency's public page (T-2150a, D-22150a): the same answer, and whether the resume link went to
 * the email address typed on the form. When it did not (mail is off or failed), the page shows the link instead. A staff
 * address is never mailed but answers `true`, so the reply does not tell who is staff.
 */
export class CreatedVendorPublicPageDraftResponse extends CreatedVendorRegistrationDraftResponse {
  @ApiProperty()
  emailed: boolean;
}
