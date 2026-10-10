import { LEAVE_STATUSES, type LeaveStatus, type Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

/** One audit row: who moved the leave from which status to which, when, and why. */
export class LeaveStatusChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Null on the first row, when the leave was asked for. */
  @ApiProperty({ enum: LEAVE_STATUSES, nullable: true })
  fromStatus: LeaveStatus | null;

  @ApiProperty({ enum: LEAVE_STATUSES })
  toStatus: LeaveStatus;

  @ApiProperty({ type: PersonSummary })
  changedBy: PersonSummary;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

/** A leave request in the list, and the body of every leave route. */
export class LeaveResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Shown as LV-0001. */
  @ApiProperty()
  code: number;

  @ApiProperty({ type: PersonSummary })
  person: PersonSummary;

  /** First day off, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  startDate: string;

  /** Last day off, `YYYY-MM-DD`, on or after `startDate`. */
  @ApiProperty({ type: String, format: 'date' })
  endDate: string;

  /** Calendar days from first to last, both included. */
  @ApiProperty()
  days: number;

  @ApiProperty()
  reason: string;

  @ApiProperty({ enum: LEAVE_STATUSES })
  status: LeaveStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  /** Status log, oldest first: asked, then at most one decision and one cancel. */
  @ApiProperty({ type: [LeaveStatusChangeResponse] })
  history: LeaveStatusChangeResponse[];

  /** Whether the signed-in user may approve or reject it now. The API checks again on the action. */
  @ApiProperty()
  canDecide: boolean;

  /** Whether the signed-in user may cancel it now (their own, pending or not yet started). */
  @ApiProperty()
  canCancel: boolean;
}

export class LeavePage implements Page<LeaveResponse> {
  @ApiProperty({ type: [LeaveResponse] })
  items: LeaveResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
