import { VENDOR_SPECIALTIES, type VendorSpecialty } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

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
