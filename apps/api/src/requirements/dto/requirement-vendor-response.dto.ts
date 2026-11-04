import {
  VENDOR_JOB_RESPONSES,
  type Page,
  type VendorJobResponseKind,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `response` narrows the list to one kind of answer. */
export class ListRequirementVendorResponsesQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: VENDOR_JOB_RESPONSES })
  @IsOptional()
  @IsIn(VENDOR_JOB_RESPONSES, {
    message: 'Choose accepted, interested or declined.',
  })
  response?: VendorJobResponseKind;
}

/** One vendor's answer to a job, as staff see it on the job (T-879, D-259): the vendor's name and code, never its terms or contacts. */
export class RequirementVendorResponse {
  @ApiProperty({ format: 'uuid' })
  vendorId: string;

  /** Human code; show it as `VEN-0001`. */
  @ApiProperty({ type: 'integer' })
  vendorCode: number;

  @ApiProperty()
  vendorName: string;

  @ApiProperty({ enum: VENDOR_JOB_RESPONSES })
  response: VendorJobResponseKind;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ format: 'date-time' })
  respondedAt: Date;
}

/** How many vendors gave each answer, whatever the filter and page. */
export class RequirementVendorResponseCounts {
  @ApiProperty({ type: 'integer' })
  accepted: number;

  @ApiProperty({ type: 'integer' })
  interested: number;

  @ApiProperty({ type: 'integer' })
  declined: number;
}

export class RequirementVendorResponsePage implements Page<RequirementVendorResponse> {
  @ApiProperty({ type: [RequirementVendorResponse] })
  items: RequirementVendorResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  @ApiProperty({ type: RequirementVendorResponseCounts })
  counts: RequirementVendorResponseCounts;
}
