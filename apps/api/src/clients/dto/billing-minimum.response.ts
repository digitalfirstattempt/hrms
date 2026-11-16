import {
  MINIMUM_CHANGE_ACTIONS,
  MINIMUM_EXCEPTION_KINDS,
  MINIMUM_REQUEST_STATUSES,
  type MinimumChangeAction,
  type MinimumExceptionKind,
  type MinimumRequestStatus,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { ClientManager } from './client.response.js';

/** Figures that start to apply in a later month (T-1151). */
export class ScheduledMinimum {
  /** `YYYY-MM-01`. */
  @ApiProperty({ type: String, format: 'date' })
  effectiveFrom: string;

  @ApiProperty({ type: Number, nullable: true })
  minMonthlyPaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  minHeadcount: number | null;
}

/** The client's standing minimum billing in force this month. Both figures null = none. */
export class BillingMinimumResponse {
  @ApiProperty({ type: Number, nullable: true })
  minMonthlyPaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  minHeadcount: number | null;

  /** Quarterly commitment: the shortfall is billed once at the quarter end (T-1150). */
  @ApiProperty({ type: Number, nullable: true })
  minQuarterlyPaise: number | null;

  /** Retainer paid apart from the invoice; the minimum monthly charge is billed less it (T-1907). */
  @ApiProperty({ type: Number, nullable: true })
  retainerPaise: number | null;

  /** `YYYY-MM-01` the figures in force started; null = no start month. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  effectiveFrom: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  updatedAt: string | null;

  @ApiProperty({ type: ClientManager, nullable: true })
  updatedBy: ClientManager | null;

  /** Steps that start in a later month, soonest first. */
  @ApiProperty({ type: ScheduledMinimum, isArray: true })
  later: ScheduledMinimum[];

  /** Set when the saved figures cannot apply under the fee model in force today (the model changed after they were saved). */
  @ApiProperty({ type: String, nullable: true })
  warning: string | null;
}

export class MinimumExceptionResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** `YYYY-MM-01`. */
  @ApiProperty({ type: String, format: 'date' })
  month: string;

  @ApiProperty({ enum: MINIMUM_EXCEPTION_KINDS })
  kind: MinimumExceptionKind;

  @ApiProperty({ type: Number, nullable: true })
  minMonthlyPaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  minHeadcount: number | null;

  @ApiProperty()
  reason: string;

  @ApiProperty({ type: ClientManager })
  createdBy: ClientManager;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  /** Set when the exception was cancelled; a cancelled one no longer applies. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  cancelledAt: string | null;

  @ApiProperty({ type: String, nullable: true })
  cancelReason: string | null;
}

export class MinimumExceptionPage implements Page<MinimumExceptionResponse> {
  @ApiProperty({ type: [MinimumExceptionResponse] })
  items: MinimumExceptionResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class MinimumChangeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: MINIMUM_CHANGE_ACTIONS })
  action: MinimumChangeAction;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  month: string | null;

  @ApiProperty({ type: Number, nullable: true })
  fromMinMonthlyPaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  toMinMonthlyPaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  fromMinQuarterlyPaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  toMinQuarterlyPaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  fromRetainerPaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  toRetainerPaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  fromMinHeadcount: number | null;

  @ApiProperty({ type: Number, nullable: true })
  toMinHeadcount: number | null;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: ClientManager })
  changedBy: ClientManager;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

/** A Manager's request for a month exception, waiting for the Owner (T-1152, D-1126). */
export class MinimumRequestResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** `YYYY-MM-01`. */
  @ApiProperty({ type: String, format: 'date' })
  month: string;

  @ApiProperty({ enum: MINIMUM_EXCEPTION_KINDS })
  kind: MinimumExceptionKind;

  @ApiProperty({ type: Number, nullable: true })
  minMonthlyPaise: number | null;

  @ApiProperty({ type: Number, nullable: true })
  minHeadcount: number | null;

  @ApiProperty()
  reason: string;

  @ApiProperty({ enum: MINIMUM_REQUEST_STATUSES })
  status: MinimumRequestStatus;

  @ApiProperty({ type: ClientManager })
  requestedBy: ClientManager;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: ClientManager, nullable: true })
  decidedBy: ClientManager | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  decidedAt: string | null;

  @ApiProperty({ type: String, nullable: true })
  decisionNote: string | null;
}

export class MinimumRequestPage implements Page<MinimumRequestResponse> {
  @ApiProperty({ type: [MinimumRequestResponse] })
  items: MinimumRequestResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class MinimumChangePage implements Page<MinimumChangeResponse> {
  @ApiProperty({ type: [MinimumChangeResponse] })
  items: MinimumChangeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
