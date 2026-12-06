import {
  VENDOR_AGREEMENT_STATES,
  VENDOR_SPECIALTIES,
  type VendorAgreementState,
  type VendorSpecialty,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { VendorAgreementPdfResponse } from '../../vendors/dto/vendor-agreement-terms.dto.js';

/**
 * What the signed-in vendor sees of its own sourcing profile (T-960, D-408): the three fields staff
 * record in F-143 and nothing else. No payout terms, owner, notes, caps, status or staff names.
 */
export class PortalProfileResponse {
  /** What the vendor sources best; empty = not stated. */
  @ApiProperty({ enum: VENDOR_SPECIALTIES, isArray: true })
  specialties: VendorSpecialty[];

  /** Cities the vendor hires in; empty = not stated. */
  @ApiProperty({ type: [String] })
  preferredCities: string[];

  /** Candidates a month the vendor says it can source; null = not stated. */
  @ApiProperty({ type: 'integer', nullable: true })
  sourcingCapacity: number | null;
}

/** The vendor agreement as the vendor sees it (T-1717, D-1710): the text in force and whether it is accepted. */
export class PortalAgreementResponse {
  @ApiProperty({ description: 'True until the version in force is accepted.' })
  required: boolean;

  @ApiProperty({ type: Number, nullable: true })
  acceptedVersion: number | null;

  @ApiProperty() currentVersion: number;

  @ApiProperty() accepted: boolean;

  @ApiProperty({ enum: VENDOR_AGREEMENT_STATES })
  state: VendorAgreementState;

  @ApiProperty({ description: 'The text of the version in force.' })
  body: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'When the version in force was published; null for the built-in first version.',
  })
  effectiveFrom: string | null;

  /** The PDF of the version in force, to open before accepting (T-2066, D-2202); null when it has none. */
  @ApiProperty({ type: VendorAgreementPdfResponse, nullable: true })
  pdf: VendorAgreementPdfResponse | null;
}
