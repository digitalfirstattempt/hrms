import type { Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

export class LeaveTypeResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  paid: boolean;

  /** Days per India calendar year; null = no cap. Always null on an unpaid type. */
  @ApiProperty({ type: Number, nullable: true })
  yearlyAllowanceDays: number | null;

  /** Off = retired: old requests keep it, new ones can't pick it. */
  @ApiProperty()
  active: boolean;
}

export class LeaveTypePage implements Page<LeaveTypeResponse> {
  @ApiProperty({ type: [LeaveTypeResponse] })
  items: LeaveTypeResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class HolidayResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  date: string;

  @ApiProperty()
  name: string;
}

export class HolidayPage implements Page<HolidayResponse> {
  @ApiProperty({ type: [HolidayResponse] })
  items: HolidayResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

export class WeeklyOffsResponse {
  /** 0 = Sunday to 6 = Saturday, ascending. Sunday until the Owner sets it. */
  @ApiProperty({ type: [Number] })
  days: number[];

  /** Null while it has never been set. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  updatedAt: string | null;

  @ApiProperty({ type: PersonSummary, nullable: true })
  updatedBy: PersonSummary | null;
}
