import { ApiProperty } from '@nestjs/swagger';

/** The signed-in vendor, returned by vendor login and `/vendor-portal/auth/me`. No staff data. */
export class VendorSessionResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code, shown as VEN-0001. */
  @ApiProperty()
  code: number;

  /** The vendor's own name. */
  @ApiProperty()
  name: string;

  @ApiProperty()
  contactName: string;

  @ApiProperty()
  email: string;

  /** The vendor's main login; false = a recruiter seat (T-886, D-369). */
  @ApiProperty()
  isMain: boolean;

  /** The recruitment agency the vendor works with, for the portal's sentences (T-2508). */
  @ApiProperty()
  agencyName: string;
}
