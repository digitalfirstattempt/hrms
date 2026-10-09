import { TASK_STATUSES, type TaskStatus } from '@fa/shared';
import { ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { IsIn, ValidateIf } from 'class-validator';
import { CreateTaskDto } from './create-task.dto.js';

/**
 * Every create field except `kind`, all optional, plus `status`. A missing field is left unchanged;
 * `null` clears `notes` and `dueDate` and fails on the others (`skipNullProperties: false`).
 * The assignee may change only `status`; the creator (or the Owner) may change everything.
 */
export class UpdateTaskDto extends PartialType(
  OmitType(CreateTaskDto, ['kind'] as const),
  { skipNullProperties: false },
) {
  @ApiPropertyOptional({ enum: TASK_STATUSES })
  @ValidateIf((_, value) => value !== undefined)
  @IsIn(TASK_STATUSES, { message: 'Choose a valid status.' })
  status?: TaskStatus;
}
