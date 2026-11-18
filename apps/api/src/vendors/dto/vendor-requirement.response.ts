import {
  REQUIREMENT_STATUSES,
  VENDOR_JOB_RESPONSES,
  type Page,
  type RequirementStatus,
  type VendorJobResponseKind,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** The client of a shared requirement. Staff see it; the vendor portal never does (D-051). */
export class VendorRequirementClient {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

/** A requirement shared with a vendor, as staff see it in the vendor's sheet (T-705, D-051). */
export class VendorRequirementResponse {
  /** The requirement's id. */
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code; show it as `REQ-0001`. */
  @ApiProperty()
  code: number;

  @ApiProperty()
  title: string;

  @ApiProperty({ type: String, nullable: true })
  location: string | null;

  @ApiProperty({ enum: REQUIREMENT_STATUSES })
  status: RequirementStatus;

  @ApiProperty({ type: VendorRequirementClient })
  client: VendorRequirementClient;

  /** The vendor's current answer on this job from its portal (T-879), or null when it has not answered (T-1694). */
  @ApiProperty({ enum: VENDOR_JOB_RESPONSES, nullable: true })
  response: VendorJobResponseKind | null;

  /** When it was shared with this vendor. */
  @ApiProperty({ type: String, format: 'date-time' })
  assignedAt: string;
}

export class VendorRequirementPage implements Page<VendorRequirementResponse> {
  @ApiProperty({ type: [VendorRequirementResponse] })
  items: VendorRequirementResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
