import { VENDOR_STATUSES, type Page, type VendorStatus } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

/** The recruiter a vendor is mapped to after a change (T-1902). */
export class VendorRecruiterResponse {
  @ApiProperty({ format: 'uuid' })
  vendorId: string;

  /** Null = not mapped. */
  @ApiProperty({ type: PersonSummary, nullable: true })
  recruiter: PersonSummary | null;
}

/** How many vendors one recruiter holds, in the caller's vendors. */
export class RecruiterVendorCount {
  @ApiProperty({ type: PersonSummary })
  recruiter: PersonSummary;

  @ApiProperty({ type: 'integer' })
  vendorCount: number;
}

export class RecruiterVendorCountPage implements Page<RecruiterVendorCount> {
  @ApiProperty({ type: [RecruiterVendorCount] })
  items: RecruiterVendorCount[];

  /** Active recruiters the caller may map vendors to. */
  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** Vendors in the caller's scope that no recruiter holds. */
  @ApiProperty({ type: 'integer' })
  unmappedCount: number;
}

/** One vendor mapped to the signed-in recruiter, with its track record for them. */
export class MappedVendorResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: 'integer' })
  code: number;

  @ApiProperty()
  name: string;

  @ApiProperty()
  city: string;

  @ApiProperty({ enum: VENDOR_STATUSES })
  status: VendorStatus;

  /** Candidates this vendor submitted while mapped to the recruiter. */
  @ApiProperty({ type: 'integer' })
  candidates: number;

  /** Live pipeline entries of those candidates. */
  @ApiProperty({ type: 'integer' })
  submissions: number;

  @ApiProperty({ type: 'integer' })
  interviews: number;

  /** Entries now at Selected or Joined. */
  @ApiProperty({ type: 'integer' })
  selections: number;

  /** Entries now at Joined. */
  @ApiProperty({ type: 'integer' })
  joinings: number;
}

export class MappedVendorPage implements Page<MappedVendorResponse> {
  @ApiProperty({ type: [MappedVendorResponse] })
  items: MappedVendorResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
