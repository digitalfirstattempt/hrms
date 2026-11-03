import { ApiProperty } from '@nestjs/swagger';

export class VendorUsedJobResponse {
  @ApiProperty({ format: 'uuid' })
  requirementId: string;

  /** Shown as REQ-0001. */
  @ApiProperty({ type: 'integer' })
  code: number;

  @ApiProperty()
  title: string;

  /** The vendor's open submissions on this job (compare with `maxOpenPerJob`). */
  @ApiProperty({ type: 'integer' })
  openSubmissions: number;
}

/** A vendor's submission caps and what it holds against them (T-880, D-246). */
export class VendorCapsResponse {
  /** Most jobs with open submissions at once; null = no limit. */
  @ApiProperty({ type: 'integer', nullable: true })
  maxActiveJobs: number | null;

  /** Most open submissions on one job; null = no limit. */
  @ApiProperty({ type: 'integer', nullable: true })
  maxOpenPerJob: number | null;

  /** Jobs the vendor has open submissions on now (compare with `maxActiveJobs`). */
  @ApiProperty({ type: 'integer' })
  activeJobs: number;

  /** Those jobs, most open submissions first, at most 100. */
  @ApiProperty({ type: [VendorUsedJobResponse] })
  jobs: VendorUsedJobResponse[];
}
