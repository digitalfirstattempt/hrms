import {
  BUILDER_DATASETS,
  REPORT_KINDS,
  type BuilderDataset,
  SCHEDULE_FREQUENCIES,
  SCHEDULE_RUN_STATUSES,
  type Page,
  type ReportKind,
  type ScheduleFrequency,
  type ScheduleRunStatus,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

/** The latest run of a schedule: one due time, and whether its mail went. */
export class ScheduledReportRunSummary {
  @ApiProperty({ type: String, format: 'date-time' })
  dueAt: string;

  @ApiProperty({ enum: SCHEDULE_RUN_STATUSES })
  status: ScheduleRunStatus;

  @ApiProperty({ type: String, nullable: true })
  error: string | null;

  @ApiProperty({ type: Number, nullable: true })
  rowCount: number | null;

  @ApiProperty({ type: Number, nullable: true })
  recipientCount: number | null;
}

/** The saved builder report a schedule mails (T-2300). */
export class ScheduledBuilderReport {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: BUILDER_DATASETS })
  dataset: BuilderDataset;
}

export class ScheduledReportResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: PersonSummary })
  owner: PersonSummary;

  @ApiProperty({
    enum: REPORT_KINDS,
    nullable: true,
    description: 'The standard report; null for a saved builder report.',
  })
  kind: ReportKind | null;

  @ApiProperty({ type: ScheduledBuilderReport, nullable: true })
  builderReport: ScheduledBuilderReport | null;

  @ApiProperty({ type: String, nullable: true })
  statusFilter: string | null;

  @ApiProperty({ enum: SCHEDULE_FREQUENCIES })
  frequency: ScheduleFrequency;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'ISO weekday (weekly).',
  })
  weekday: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Day of the month (monthly).',
  })
  dayOfMonth: number | null;

  @ApiProperty({
    example: '09:00',
    description: 'Time sent, HH:MM India time.',
  })
  time: string;

  @ApiProperty()
  paused: boolean;

  @ApiProperty({ type: [PersonSummary] })
  recipients: PersonSummary[];

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When it is next due; null while paused.',
  })
  nextDueAt: string | null;

  @ApiProperty({ type: ScheduledReportRunSummary, nullable: true })
  lastRun: ScheduledReportRunSummary | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class ScheduledReportPage implements Page<ScheduledReportResponse> {
  @ApiProperty({ type: [ScheduledReportResponse] })
  items: ScheduledReportResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class ScheduleRecipientPage implements Page<PersonSummary> {
  @ApiProperty({ type: [PersonSummary] })
  items: PersonSummary[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
