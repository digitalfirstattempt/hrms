import {
  REQUIREMENT_ASSIGNMENT_ACTIONS,
  type Page,
  type RequirementAssignmentAction,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { AssigneeSummary } from './requirement.response.js';

/**
 * One row of a requirement's assignment trail (T-208, D-062): a person put on or taken off it,
 * and by whom. A removed person's row in the assignments list is gone; this row is what is left.
 */
export class AssignmentChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: REQUIREMENT_ASSIGNMENT_ACTIONS })
  action: RequirementAssignmentAction;

  @ApiProperty({ type: AssigneeSummary })
  user: AssigneeSummary;

  @ApiProperty({ type: AssigneeSummary })
  changedBy: AssigneeSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class AssignmentChangePage implements Page<AssignmentChangeResponse> {
  @ApiProperty({ type: [AssignmentChangeResponse] })
  items: AssignmentChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
