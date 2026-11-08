import {
  TIMESHEET_DAY_STATUSES,
  TIMESHEET_STATUSES,
  type Page,
  type TimesheetDayStatus,
  type TimesheetStatus,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { ClientEscalationClient } from '../../clients/dto/client-escalation.response.js';
import { DeploymentEmployee } from '../../employees/dto/deployment.response.js';

export class TimesheetDeployment {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  site: string;

  @ApiProperty({ type: String, nullable: true })
  branch: string | null;

  @ApiProperty({ type: String, format: 'date' })
  startsOn: string;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  endsOn: string | null;
}

/** Day counts, worked minutes and how many days are still to record. A half day counts in `halfDays`. */
export class TimesheetSummary {
  @ApiProperty()
  present: number;

  @ApiProperty()
  halfDays: number;

  @ApiProperty()
  absent: number;

  @ApiProperty()
  leave: number;

  @ApiProperty()
  holiday: number;

  @ApiProperty()
  weekOff: number;

  @ApiProperty()
  workedMinutes: number;

  /** Days of the month inside the deployment's dates that have no entry yet. */
  @ApiProperty()
  missing: number;
}

export class TimesheetPerson {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

export class TimesheetApproval {
  @ApiProperty()
  approverName: string;

  @ApiProperty({ type: String, format: 'date' })
  approvedOn: string;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  recordedAt: string;

  @ApiProperty({ type: TimesheetPerson })
  recordedBy: TimesheetPerson;
}

export class TimesheetVerification {
  @ApiProperty({ type: String, format: 'date-time' })
  at: string;

  @ApiProperty({ type: TimesheetPerson })
  by: TimesheetPerson;
}

export class TimesheetSummaryRow {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: String, example: '2026-11', description: 'YYYY-MM.' })
  month: string;

  @ApiProperty({ enum: TIMESHEET_STATUSES })
  status: TimesheetStatus;

  @ApiProperty({ type: DeploymentEmployee })
  employee: DeploymentEmployee;

  @ApiProperty({ type: ClientEscalationClient })
  client: ClientEscalationClient;

  @ApiProperty({ type: TimesheetDeployment })
  deployment: TimesheetDeployment;

  @ApiProperty({ type: TimesheetSummary })
  summary: TimesheetSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: string;
}

export class TimesheetDay {
  @ApiProperty({ type: String, format: 'date' })
  day: string;

  @ApiProperty({ enum: TIMESHEET_DAY_STATUSES })
  status: TimesheetDayStatus;

  @ApiProperty({ type: Number, nullable: true })
  workedMinutes: number | null;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;
}

export class TimesheetEvidenceFile {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  fileName: string;

  @ApiProperty()
  mimeType: string;

  @ApiProperty()
  sizeBytes: number;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class TimesheetChangeRow {
  @ApiProperty({ enum: TIMESHEET_STATUSES, nullable: true })
  fromStatus: TimesheetStatus | null;

  @ApiProperty({ enum: TIMESHEET_STATUSES })
  toStatus: TimesheetStatus;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: TimesheetPerson })
  changedBy: TimesheetPerson;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

/** One timesheet with its days, evidence and steps (T-898, F-165, D-309). */
export class TimesheetResponse extends TimesheetSummaryRow {
  @ApiProperty({ type: [TimesheetDay] })
  days: TimesheetDay[];

  @ApiProperty({ type: TimesheetVerification, nullable: true })
  verification: TimesheetVerification | null;

  @ApiProperty({ type: TimesheetApproval, nullable: true })
  approval: TimesheetApproval | null;

  @ApiProperty({ type: [TimesheetEvidenceFile] })
  evidence: TimesheetEvidenceFile[];

  @ApiProperty({ type: [TimesheetChangeRow] })
  changes: TimesheetChangeRow[];
}

export class TimesheetPage implements Page<TimesheetSummaryRow> {
  @ApiProperty({ type: [TimesheetSummaryRow] })
  items: TimesheetSummaryRow[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** NONE: no timesheet for the month. DRAFT and VERIFIED: one exists but the client has not approved it. */
export const MISSING_TIMESHEET_STATES = ['NONE', 'DRAFT', 'VERIFIED'] as const;
export type MissingTimesheetState = (typeof MISSING_TIMESHEET_STATES)[number];

/** A deployed person with no client-approved timesheet for the month (T-982). */
export class MissingTimesheetRow {
  @ApiProperty({ type: DeploymentEmployee })
  employee: DeploymentEmployee;

  @ApiProperty({ type: ClientEscalationClient })
  client: ClientEscalationClient;

  @ApiProperty({ type: TimesheetDeployment })
  deployment: TimesheetDeployment;

  @ApiProperty({ enum: MISSING_TIMESHEET_STATES })
  state: MissingTimesheetState;

  /** The month's draft or verified timesheet, null when none exists yet. */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  timesheetId: string | null;
}

export class MissingTimesheetPage implements Page<MissingTimesheetRow> {
  @ApiProperty({ type: [MissingTimesheetRow] })
  items: MissingTimesheetRow[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
