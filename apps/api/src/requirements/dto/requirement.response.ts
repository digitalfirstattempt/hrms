import {
  REQUIREMENT_STATUSES,
  ROLES,
  type Page,
  type RequirementStatus,
  type Role,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

/** The client a requirement belongs to. `code` is shown as CLI-0001. */
export class RequirementClientSummary {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;
}

/** A staff member on an assignment: the assignee or who assigned them. */
export class AssigneeSummary {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ROLES })
  role: Role;
}

export class RequirementAssignmentResponse {
  @ApiProperty({ type: AssigneeSummary })
  user: AssigneeSummary;

  @ApiProperty({ type: AssigneeSummary })
  assignedBy: AssigneeSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  assignedAt: string;
}

/** A job opening, in the list and as the body of every write. */
export class RequirementResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code, shown as REQ-0001. */
  @ApiProperty()
  code: number;

  @ApiProperty()
  title: string;

  @ApiProperty()
  openings: number;

  @ApiProperty({ enum: REQUIREMENT_STATUSES })
  status: RequirementStatus;

  @ApiProperty({ type: RequirementClientSummary })
  client: RequirementClientSummary;

  /** Oldest first. A requirement has at most `MAX_ASSIGNEES` (50). */
  @ApiProperty({ type: [RequirementAssignmentResponse] })
  assignments: RequirementAssignmentResponse[];

  /** When the opening was added; its age counts from here. */
  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;
}

export class RequirementPage implements Page<RequirementResponse> {
  @ApiProperty({ type: [RequirementResponse] })
  items: RequirementResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
