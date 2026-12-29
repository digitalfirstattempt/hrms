import {
  REQUIREMENT_APPROVAL_STATUSES,
  REQUIREMENT_PRIORITIES,
  REQUIREMENT_STATUSES,
  type RequirementApprovalStatus,
  type RequirementPriority,
  type RequirementStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';
import { trimOrNull } from '../../common/text.js';

/**
 * `q` matches the title, the client's name or the location. Archived requirements are left
 * out. Newest first.
 */
export class ListRequirementsQuery extends PaginationQuery {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid client.' })
  clientId?: string;

  @ApiPropertyOptional({ enum: REQUIREMENT_STATUSES })
  @IsOptional()
  @IsIn(REQUIREMENT_STATUSES, { message: 'Choose a valid status.' })
  status?: RequirementStatus;

  @ApiPropertyOptional({ enum: REQUIREMENT_PRIORITIES })
  @IsOptional()
  @IsIn(REQUIREMENT_PRIORITIES, { message: 'Choose a valid priority.' })
  priority?: RequirementPriority;

  @ApiPropertyOptional({ enum: REQUIREMENT_APPROVAL_STATUSES })
  @IsOptional()
  @IsIn(REQUIREMENT_APPROVAL_STATUSES, {
    message: 'Choose a valid approval status.',
  })
  approval?: RequirementApprovalStatus;

  /** Requirements whose location contains this text, ignoring case. Empty is no filter. */
  @ApiPropertyOptional({ example: 'Pune' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  location?: string | null;

  /** Only requirements this person is assigned to. */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid assignee.' })
  assigneeId?: string;

  /** A live custom field of jobs (`GET /custom-fields?entity=REQUIREMENT`) to filter by; needs `customValue` (T-2426). */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid field.' })
  customField?: string;

  /** The value that field must have: exact for choice, number, date and yes/no (`true` or `false`), contains for text. */
  @ApiPropertyOptional({ type: String, maxLength: 500 })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  customValue?: string | null;
}
