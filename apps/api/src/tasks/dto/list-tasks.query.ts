import {
  TASK_KINDS,
  TASK_STATUSES,
  type TaskKind,
  type TaskStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** Whose tasks: assigned to me, created by me for someone else, or everything I can see. */
export const TASK_VIEWS = ['MINE', 'CREATED', 'ALL'] as const;
export type TaskView = (typeof TASK_VIEWS)[number];

/**
 * Due window, by business date in Asia/Kolkata. `OVERDUE` is due before today and not done;
 * `LATER` is due after tomorrow. `DUE` is due today or overdue and not done (T-2507): what the
 * dashboard's due tiles count.
 */
export const TASK_DUE_WINDOWS = [
  'OVERDUE',
  'TODAY',
  'TOMORROW',
  'LATER',
  'DUE',
] as const;
export type TaskDueWindow = (typeof TASK_DUE_WINDOWS)[number];

/** `q` matches the title. Archived tasks are left out. Sorted by due date (none last), then newest. */
export class ListTasksQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: TASK_KINDS })
  @IsOptional()
  @IsIn(TASK_KINDS, { message: 'Choose a task or a follow-up.' })
  kind?: TaskKind;

  @ApiPropertyOptional({ enum: TASK_STATUSES })
  @IsOptional()
  @IsIn(TASK_STATUSES, { message: 'Choose a valid status.' })
  status?: TaskStatus;

  @ApiPropertyOptional({ enum: TASK_VIEWS, default: 'ALL' })
  @IsOptional()
  @IsIn(TASK_VIEWS, { message: 'Choose mine, created or all.' })
  view: TaskView = 'ALL';

  @ApiPropertyOptional({ enum: TASK_DUE_WINDOWS })
  @IsOptional()
  @IsIn(TASK_DUE_WINDOWS, {
    message: 'Choose overdue, today, tomorrow, later or due.',
  })
  due?: TaskDueWindow;
}
