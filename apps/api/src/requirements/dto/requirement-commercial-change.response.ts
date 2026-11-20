import {
  REQUIREMENT_COMMERCIAL_STATUSES,
  REQUIREMENT_SALARY_BASES,
  type Page,
  type RequirementCommercialStatus,
  type RequirementSalaryBasis,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { FeeSlabBody } from '../../clients/dto/client-commercial.response.js';
import { AssigneeSummary } from './requirement.response.js';

/**
 * One step of a JD's fee override (T-2151, D-2456): proposed, approved, rejected or set by the Owner, with the override
 * as it stood at that step. Fee roles only.
 */
export class RequirementCommercialChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Null on the first step of a requirement made with fee terms. */
  @ApiProperty({ enum: REQUIREMENT_COMMERCIAL_STATUSES, nullable: true })
  fromStatus: RequirementCommercialStatus | null;

  @ApiProperty({ enum: REQUIREMENT_COMMERCIAL_STATUSES })
  toStatus: RequirementCommercialStatus;

  /** The reason of a rejection; null otherwise. */
  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: 'integer', nullable: true })
  feePaise: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  feePercentBp: number | null;

  @ApiProperty({ enum: REQUIREMENT_SALARY_BASES, nullable: true })
  feeCtcBasis: RequirementSalaryBasis | null;

  @ApiProperty({ type: [FeeSlabBody], nullable: true })
  feeSlabs: FeeSlabBody[] | null;

  @ApiProperty({ type: 'integer', nullable: true })
  paymentTermsDays: number | null;

  @ApiProperty({ type: AssigneeSummary })
  changedBy: AssigneeSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class RequirementCommercialChangePage implements Page<RequirementCommercialChangeResponse> {
  @ApiProperty({ type: [RequirementCommercialChangeResponse] })
  items: RequirementCommercialChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
