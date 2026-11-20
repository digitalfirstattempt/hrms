import {
  SLA_CLOCKS,
  SLA_STATES,
  type Page,
  type SlaClock,
  type SlaState,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';

export class SlaPerson {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

export class SlaCandidate extends SlaPerson {
  /** Human code number, shown as CAND-0001. */
  @ApiProperty({ type: 'integer' })
  code: number;
}

export class SlaRequirement {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Human code number, shown as REQ-0001. */
  @ApiProperty({ type: 'integer' })
  code: number;

  @ApiProperty()
  title: string;
}

/** One running clock: an interview waiting for feedback, or a submission waiting for a shortlist or a joining (T-889, D-198). */
export class SlaRow {
  @ApiProperty({ enum: SLA_CLOCKS })
  clock: SlaClock;

  @ApiProperty({ format: 'uuid' })
  submissionId: string;

  /** The interview a FEEDBACK clock runs on; null for the other clocks. */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  interviewId: string | null;

  /** The interview's round; null for the other clocks. */
  @ApiProperty({ type: 'integer', nullable: true })
  round: number | null;

  /** The interview's `scheduledAt` for a FEEDBACK clock (T-2241); null for the other clocks. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  interviewAt: string | null;

  /** False for a FEEDBACK clock of a day-only interview (T-2157, T-2241): `interviewAt` is then the start of its India day and `startedAt` the day's end. True otherwise. */
  @ApiProperty()
  timeSet: boolean;

  @ApiProperty({ type: SlaCandidate })
  candidate: SlaCandidate;

  @ApiProperty({ type: SlaRequirement })
  requirement: SlaRequirement;

  @ApiProperty({ type: SlaPerson })
  client: SlaPerson;

  @ApiProperty({ type: SlaPerson })
  owner: SlaPerson;

  /** When the clock started: the interview's start, or the submission's last stage change. */
  @ApiProperty({ type: String, format: 'date-time' })
  startedAt: string;

  /** `startedAt` plus the target. */
  @ApiProperty({ type: String, format: 'date-time' })
  dueAt: string;

  @ApiProperty({ type: 'integer', minimum: 0 })
  elapsedHours: number;

  /** Whole hours past `dueAt`; 0 while on track. */
  @ApiProperty({ type: 'integer', minimum: 0 })
  overdueHours: number;

  @ApiProperty({ enum: SLA_STATES })
  state: SlaState;
}

/** Running and breached clocks of one kind, over everything the caller may see. */
export class SlaCount {
  @ApiProperty({ enum: SLA_CLOCKS })
  clock: SlaClock;

  @ApiProperty({ type: 'integer', minimum: 0 })
  running: number;

  @ApiProperty({ type: 'integer', minimum: 0 })
  breached: number;

  /** The target in hours (joining: days times 24). */
  @ApiProperty({ type: 'integer', minimum: 1 })
  targetHours: number;
}

export class SlaPage implements Page<SlaRow> {
  @ApiProperty({ type: [SlaRow] })
  items: SlaRow[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;

  /** One entry per clock, in `SLA_CLOCKS` order, ignoring the filters. */
  @ApiProperty({ type: [SlaCount] })
  counts: SlaCount[];
}
