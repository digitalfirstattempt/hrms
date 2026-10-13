import { ApiProperty } from '@nestjs/swagger';

/** The signed-in vendor, returned by vendor login and `/vendor-portal/auth/me`. No staff data. */
export class VendorSessionResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code, shown as VEN-0001. */
  @ApiProperty()
  code: number;

  /** The agency name. */
  @ApiProperty()
  name: string;

  @ApiProperty()
  contactName: string;

  @ApiProperty()
  email: string;
}
