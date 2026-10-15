import {
  ROLES,
  TASK_KINDS,
  TASK_STATUSES,
  type Page,
  type Role,
  type TaskKind,
  type TaskStatus,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

/** The candidate a follow-up is about (T-410). Shown only when the caller can see that candidate. */
export class TaskCandidate {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code, shown as CAND-0001. */
  @ApiProperty()
  code: number;

  @ApiProperty()
  name: string;
}

/** A task or follow-up, and the body of create, update and archive. */
export class TaskResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: TASK_KINDS })
  kind: TaskKind;

  @ApiProperty()
  title: string;

  @ApiProperty({ type: String, nullable: true })
  notes: string | null;

  /** Business date, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  dueDate: string | null;

  @ApiProperty({ enum: TASK_STATUSES })
  status: TaskStatus;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  completedAt: string | null;

  @ApiProperty({ type: PersonSummary })
  assignee: PersonSummary;

  @ApiProperty({ type: PersonSummary })
  createdBy: PersonSummary;

  /** `null` when nothing is linked, or the caller cannot see the candidate (data scope). */
  @ApiProperty({ type: TaskCandidate, nullable: true })
  candidate: TaskCandidate | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;
}

export class TaskPage implements Page<TaskResponse> {
  @ApiProperty({ type: [TaskResponse] })
  items: TaskResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** Someone the caller may give a task to or invite to a meeting. */
export class AssigneeOption {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: ROLES })
  role: Role;

  @ApiProperty({ type: String, nullable: true })
  designation: string | null;
}

export class AssigneePage implements Page<AssigneeOption> {
  @ApiProperty({ type: [AssigneeOption] })
  items: AssigneeOption[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
