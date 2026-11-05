import { AUTOMATION_RUN_STATUSES, type AutomationRunStatus } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `GET /automation-runs`: newest first, optionally one rule or one status. */
export class ListAutomationRunsQuery extends PaginationQuery {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all')
  ruleId?: string;

  @ApiPropertyOptional({ enum: AUTOMATION_RUN_STATUSES })
  @IsOptional()
  @IsIn(AUTOMATION_RUN_STATUSES)
  status?: AutomationRunStatus;
}
