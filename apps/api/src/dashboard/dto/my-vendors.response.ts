import { ApiProperty } from '@nestjs/swagger';

/** One vendor mapped to the Recruiter (`vendors.recruiterId`, T-2046) and the Recruiter's own numbers for it. */
export class MyVendorRow {
  @ApiProperty({ format: 'uuid' })
  vendorId: string;

  @ApiProperty()
  name: string;

  /** The Recruiter's live submissions of this vendor's candidates. */
  @ApiProperty()
  submissions: number;

  /** Interviews on those submissions, cancelled ones left out. */
  @ApiProperty()
  interviews: number;

  /** Those submissions now at Selected or Joined. */
  @ApiProperty()
  selections: number;

  /** Those submissions now at Joined (D-095). */
  @ApiProperty()
  joinings: number;
}

/**
 * `GET /dashboard/my-vendors`: the vendors mapped to a Recruiter and vendor-wise own counts (T-1795, T-2046, Excel ORG-009
 * partner performance metrics). Names and counts only.
 */
export class MyVendorsResponse {
  @ApiProperty({ type: [MyVendorRow] })
  items: MyVendorRow[];

  /** True when more vendors than `MY_VENDORS_MAX` qualified, so the list is cut. */
  @ApiProperty()
  truncated: boolean;
}
