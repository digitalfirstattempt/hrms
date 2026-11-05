import {
  AUTOMATION_APPROVAL_STATUSES,
  type AutomationApprovalStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `GET /automation-approvals`: the caller's own, newest first; the Owner sees every approval. */
export class ListAutomationApprovalsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: AUTOMATION_APPROVAL_STATUSES })
  @IsOptional()
  @IsIn(AUTOMATION_APPROVAL_STATUSES)
  status?: AutomationApprovalStatus;
}
