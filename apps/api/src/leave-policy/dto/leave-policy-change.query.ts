import { LEAVE_POLICY_SUBJECTS, type LeavePolicySubject } from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `GET /leave-policy/changes`: the change log, newest first; `subject` keeps one kind of change. */
export class ListLeavePolicyChangesQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: LEAVE_POLICY_SUBJECTS })
  @IsOptional()
  @IsIn(LEAVE_POLICY_SUBJECTS, {
    message: 'Choose leave types, holidays or weekly offs.',
  })
  subject?: LeavePolicySubject;
}
