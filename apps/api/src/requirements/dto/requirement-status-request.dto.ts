import {
  REQUIREMENT_STATUS_REQUEST_STATUSES,
  REQUIREMENT_STATUSES_NEEDING_APPROVAL,
  type Page,
  type RequirementStatusNeedingApproval,
  type RequirementStatusRequestStatus,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { trim } from '../../common/text.js';
import { AssigneeSummary } from './requirement.response.js';

/** A Manager's ask to put a requirement On hold or Close it (T-1734, D-1734). The reason is mandatory. */
export class CreateRequirementStatusRequestDto {
  @ApiProperty({ enum: REQUIREMENT_STATUSES_NEEDING_APPROVAL })
  @IsIn(REQUIREMENT_STATUSES_NEEDING_APPROVAL, {
    message: 'Choose On hold or Closed.',
  })
  status: RequirementStatusNeedingApproval;

  @ApiProperty({ maxLength: 500 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Give a reason for the request.' })
  @MaxLength(500, { message: 'Keep the reason under 500 characters.' })
  reason: string;
}

/** One hold or close request with who asked, why and the Owner's decision (T-1734). */
export class RequirementStatusRequestResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: REQUIREMENT_STATUSES_NEEDING_APPROVAL })
  requestedStatus: RequirementStatusNeedingApproval;

  @ApiProperty()
  reason: string;

  @ApiProperty({ enum: REQUIREMENT_STATUS_REQUEST_STATUSES })
  status: RequirementStatusRequestStatus;

  @ApiProperty({ type: AssigneeSummary })
  requestedBy: AssigneeSummary;

  @ApiPropertyOptional({ type: AssigneeSummary, nullable: true })
  decidedBy: AssigneeSummary | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  decidedAt: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The reason given when the Owner rejected it.',
  })
  decisionNote: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class RequirementStatusRequestPage implements Page<RequirementStatusRequestResponse> {
  @ApiProperty({ type: [RequirementStatusRequestResponse] })
  items: RequirementStatusRequestResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
