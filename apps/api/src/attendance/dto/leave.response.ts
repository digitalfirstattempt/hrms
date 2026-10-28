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

/** The leave type a request or balance is about. */
export class LeaveTypeSummary {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  paid: boolean;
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

  @ApiProperty({ type: LeaveTypeSummary })
  leaveType: LeaveTypeSummary;

  /** Leave days it uses: first to last, both included, minus weekly offs and holidays, a half day counting 0.5; counted when it was asked. */
  @ApiProperty({ example: 1.5 })
  days: number;

  /** The first day is only a half day (a single half day sets this one). */
  @ApiProperty()
  startHalf: boolean;

  /** The last day is only a half day. */
  @ApiProperty()
  endHalf: boolean;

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

/** The caller's yearly balance on one leave type. */
export class LeaveBalanceResponse {
  @ApiProperty({ type: LeaveTypeSummary })
  leaveType: LeaveTypeSummary;

  /** The India calendar year the numbers are for. */
  @ApiProperty()
  year: number;

  /**
   * Days allowed this year: the type's allowance, pro-rated for a first year and plus `carriedDays`
   * (T-762, D-087). Null = no cap (always null on an unpaid type). Can end in .5.
   */
  @ApiProperty({ type: Number, nullable: true })
  allowanceDays: number | null;

  /** The part of `allowanceDays` carried over from last year's unused days; 0 when none. */
  @ApiProperty({ example: 2 })
  carriedDays: number;

  /** Approved days that start this year; a half day counts 0.5. */
  @ApiProperty({ example: 2.5 })
  usedDays: number;

  /** Allowance minus used, never below 0; null without a cap. Can end in .5. */
  @ApiProperty({ type: Number, nullable: true, example: 7.5 })
  remainingDays: number | null;
}

export class LeaveBalancePage implements Page<LeaveBalanceResponse> {
  @ApiProperty({ type: [LeaveBalanceResponse] })
  items: LeaveBalanceResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
