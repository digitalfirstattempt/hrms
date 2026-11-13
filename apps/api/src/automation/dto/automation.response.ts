import {
  AUTOMATION_ACTION_TYPES,
  AUTOMATION_APPROVAL_STATUSES,
  AUTOMATION_EVENTS,
  AUTOMATION_FIELDS,
  AUTOMATION_OPS,
  AUTOMATION_RUN_STATUSES,
  type AutomationActionType,
  type AutomationApprovalStatus,
  type AutomationEvent,
  type AutomationField,
  type AutomationOp,
  type AutomationRunStatus,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

export class AutomationConditionResponse {
  @ApiProperty({ enum: AUTOMATION_FIELDS })
  field: AutomationField;

  @ApiProperty({ enum: AUTOMATION_OPS })
  op: AutomationOp;

  @ApiProperty({ type: [String] })
  values: string[];
}

export class AutomationActionResponse {
  @ApiProperty({ enum: AUTOMATION_ACTION_TYPES })
  type: AutomationActionType;

  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiProperty({ type: String, description: 'Name of the person, as now.' })
  userName: string;

  @ApiProperty()
  text: string;

  @ApiProperty({ type: Number, nullable: true })
  dueInDays: number | null;
}

/** A rule as the Owner sees it. */
export class AutomationRuleResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: AUTOMATION_EVENTS })
  event: AutomationEvent;

  @ApiProperty({ type: [AutomationConditionResponse] })
  conditions: AutomationConditionResponse[];

  @ApiProperty({ type: [AutomationActionResponse] })
  actions: AutomationActionResponse[];

  @ApiProperty({ description: 'False while paused: it does not run.' })
  active: boolean;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  archivedAt: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastRunAt: string | null;

  @ApiProperty({ type: String })
  createdByName: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class AutomationRulePage implements Page<AutomationRuleResponse> {
  @ApiProperty({ type: [AutomationRuleResponse] })
  items: AutomationRuleResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class AutomationRunResult {
  @ApiProperty({ enum: AUTOMATION_ACTION_TYPES })
  type: AutomationActionType;

  @ApiProperty()
  ok: boolean;

  @ApiProperty({ type: String })
  message: string;
}

export class AutomationRunResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  ruleId: string;

  @ApiProperty({ type: String })
  ruleName: string;

  @ApiProperty({ enum: AUTOMATION_EVENTS })
  event: AutomationEvent;

  @ApiProperty({
    description:
      'The id the event carried (a candidate, submission, joining or invoice).',
  })
  subjectId: string;

  @ApiProperty({ enum: AUTOMATION_RUN_STATUSES })
  status: AutomationRunStatus;

  @ApiProperty({ type: [AutomationRunResult] })
  results: AutomationRunResult[];

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class AutomationRunPage implements Page<AutomationRunResponse> {
  @ApiProperty({ type: [AutomationRunResponse] })
  items: AutomationRunResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class AutomationApprovalResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ type: String })
  ruleName: string;

  @ApiProperty({ type: String })
  approverName: string;

  @ApiProperty({ format: 'uuid' })
  approverId: string;

  @ApiProperty({ enum: AUTOMATION_APPROVAL_STATUSES })
  status: AutomationApprovalStatus;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  decidedAt: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class AutomationApprovalPage implements Page<AutomationApprovalResponse> {
  @ApiProperty({ type: [AutomationApprovalResponse] })
  items: AutomationApprovalResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
