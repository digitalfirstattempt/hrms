import {
  ATTENDANCE_STATUSES,
  type AttendanceStatus,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';

/** One day's check-in and check-out. Times are UTC instants; the web shows them in India time. */
export class AttendanceRecord {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** Business day in India, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  day: string;

  @ApiProperty({ type: String, format: 'date-time' })
  checkInAt: string;

  /** Null while checked in, or when they never checked out that day. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  checkOutAt: string | null;

  /** Minutes after the shift start at check-in (0 = on time). Null when no shift applied. */
  @ApiProperty({ type: Number, nullable: true })
  lateMinutes: number | null;

  /** Whole minutes from check-in to check-out. Null until they check out. */
  @ApiProperty({ type: Number, nullable: true })
  workedMinutes: number | null;
}

/** A day in someone's attendance history (`GET /attendance`). */
export class AttendanceResponse extends AttendanceRecord {
  @ApiProperty({ type: PersonSummary })
  person: PersonSummary;
}

export class AttendancePage implements Page<AttendanceResponse> {
  @ApiProperty({ type: [AttendanceResponse] })
  items: AttendanceResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}

/** The caller's own day (`GET /attendance/today`): what the check-in button shows. */
export class TodayAttendanceResponse {
  /** The business day a check-in now would count for, `YYYY-MM-DD`. */
  @ApiProperty({ type: String, format: 'date' })
  day: string;

  /** The caller's shift, `HH:MM` India time, or null for no shift. */
  @ApiProperty({ type: String, nullable: true, example: '09:30' })
  shiftStart: string | null;

  @ApiProperty({ type: String, nullable: true, example: '18:30' })
  shiftEnd: string | null;

  @ApiProperty({ enum: ATTENDANCE_STATUSES })
  status: AttendanceStatus;

  @ApiProperty({ type: AttendanceRecord, nullable: true })
  record: AttendanceRecord | null;
}

/** One person on the team board for a day (`GET /attendance/team`). */
export class TeamAttendanceRow {
  @ApiProperty({ type: PersonSummary })
  person: PersonSummary;

  /** Their shift, `HH:MM` India time, or null for no shift. */
  @ApiProperty({ type: String, nullable: true })
  shiftStart: string | null;

  @ApiProperty({ type: String, nullable: true })
  shiftEnd: string | null;

  @ApiProperty({ enum: ATTENDANCE_STATUSES })
  status: AttendanceStatus;

  @ApiProperty({ type: AttendanceRecord, nullable: true })
  record: AttendanceRecord | null;
}

export class TeamAttendancePage implements Page<TeamAttendanceRow> {
  @ApiProperty({ type: [TeamAttendanceRow] })
  items: TeamAttendanceRow[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
