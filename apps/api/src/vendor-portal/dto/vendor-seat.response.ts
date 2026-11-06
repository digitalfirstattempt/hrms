import type { Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** One recruiter seat of the signed-in vendor. Never a hash or a staff field. */
export class VendorSeatResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  email: string;

  /** True while the seat is switched off: it cannot sign in. */
  @ApiProperty()
  disabled: boolean;

  /** Candidates this seat added (not archived). */
  @ApiProperty()
  submissionsCount: number;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class VendorSeatPage implements Page<VendorSeatResponse> {
  @ApiProperty({ type: [VendorSeatResponse] })
  items: VendorSeatResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
