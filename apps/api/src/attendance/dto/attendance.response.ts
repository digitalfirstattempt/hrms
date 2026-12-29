import {
  ATTENDANCE_STATUSES,
  BREAK_CATEGORIES,
  type AttendanceStatus,
  type BreakCategory,
  type Page,
} from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { PersonSummary } from '../../common/person-summary.response.js';
import { ShortfallResponse } from './shortfall.dto.js';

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

  /** True when signing out of the last session in use wrote `checkOutAt` (T-2043, D-2160; shown on screen T-2092). */
  @ApiProperty()
  checkOutBySignOut: boolean;

  /** Minutes after the shift start at check-in (0 = on time). Null when no shift applied. */
  @ApiProperty({ type: Number, nullable: true })
  lateMinutes: number | null;

  /** Whole minutes on breaks so far (an open one counts to now, or to check-out). */
  @ApiProperty({ type: Number })
  breakMinutes: number;

  /** Whole minutes of lunch and tea past the agency's allowances (T-2041); 0 when within them. */
  @ApiProperty({ type: Number })
  breakExcessMinutes: number;

  /** Whole minutes from check-in to check-out, breaks taken out (D-156). Null until they check out. */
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

  /** Approved leave covers only half of this day (T-760, D-078): `status` is then never ON_LEAVE. */
  @ApiProperty()
  leaveHalf: boolean;

  @ApiProperty({ type: AttendanceRecord, nullable: true })
  record: AttendanceRecord | null;

  /** When the open break started (T-798). Null unless the caller is on a break in this day. */
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  breakStartedAt: string | null;

  /** The open break was started by the web app after idle time (T-818), not by the button. */
  @ApiProperty()
  breakAuto: boolean;

  /** What the open break is called (T-1634): BREAK unless the person chose lunch or tea. */
  @ApiProperty({ enum: BREAK_CATEGORIES })
  breakCategory: BreakCategory;

  /** Minutes with no input before the web app starts an automatic break (`presence.idleMinutes`). */
  @ApiProperty({ type: Number })
  idleMinutes: number;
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

  /** Approved leave covers only half of this day (T-760, D-078): `status` is then never ON_LEAVE. */
  @ApiProperty()
  leaveHalf: boolean;

  @ApiProperty({ type: AttendanceRecord, nullable: true })
  record: AttendanceRecord | null;

  /** The day's active-hours shortfall (T-1634, T-1690), or null when it has none. */
  @ApiProperty({ type: ShortfallResponse, nullable: true })
  shortfall: ShortfallResponse | null;
}

/** Minutes per break category (T-2043, D-2161); the time away after a sign-out is not a break. */
export class BreakMinutesResponse {
  @ApiProperty()
  BREAK: number;

  @ApiProperty()
  LUNCH: number;

  @ApiProperty()
  TEA: number;
}

/** One calendar day in a month view (`GET /attendance/month`). */
export class AttendanceMonthDay {
  @ApiProperty({ type: String, format: 'date' })
  day: string;

  /** Checked in/out, on leave (no check-in), or NOT_CHECKED_IN (also weekends and future days). */
  @ApiProperty({ enum: ATTENDANCE_STATUSES })
  status: AttendanceStatus;

  /** After today in India: nothing is expected yet. */
  @ApiProperty()
  future: boolean;

  /** Checked in after the shift start (`lateMinutes` > 0). */
  @ApiProperty()
  late: boolean;

  @ApiProperty({ type: Number, nullable: true })
  lateMinutes: number | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  checkInAt: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  checkOutAt: string | null;

  /** True when signing out of the last session in use wrote `checkOutAt` (T-2043, D-2160; shown on screen T-2092). */
  @ApiProperty()
  checkOutBySignOut: boolean;

  /** Whole minutes between check-in and check-out; null until both exist. */
  @ApiProperty({ type: Number, nullable: true })
  workedMinutes: number | null;

  /** Check-in to check-out less the time signed out (T-2043); null until both exist. */
  @ApiProperty({ type: Number, nullable: true })
  loggedInMinutes: number | null;

  /** Break minutes per category; an open break counts once it ends (T-2043). */
  @ApiProperty({ type: BreakMinutesResponse })
  breakMinutes: BreakMinutesResponse;

  /** Approved leave covers the day, even when they checked in anyway. */
  @ApiProperty()
  onLeave: boolean;

  /** The approved leave covers only half of this day (T-760). */
  @ApiProperty()
  leaveHalf: boolean;

  /** The holiday's name when the day is a company holiday, else null. Marks the day only; no status or total changes. */
  @ApiProperty({ type: String, nullable: true })
  holiday: string | null;

  /** The weekday is a weekly off for the person (T-2331a). Marks the day only. */
  @ApiProperty()
  weeklyOff: boolean;

  /** An approved active-hours shortfall: the day counts as a half day (T-1726). */
  @ApiProperty()
  shortfallHalfDay: boolean;

  /** Checked out with fewer worked minutes than the person's half-day threshold (T-2190, D-22190). */
  @ApiProperty()
  shortDayHalfDay: boolean;

  /** The day counts as a half day, by the approved shortfall or the threshold. */
  @ApiProperty()
  halfDay: boolean;

  /** Comp-off earned by working this holiday: 0, 0.5 or 1 day (T-2190, D-22190). */
  @ApiProperty({ example: 1 })
  compOffDays: number;
}

/** Totals computed from the same `days` the response carries. */
export class AttendanceMonthSummary {
  /** Days with a check-in (a leave day they worked counts here, once). */
  @ApiProperty()
  daysPresent: number;

  /** Present days with a late mark. */
  @ApiProperty()
  daysLate: number;

  /** Approved-leave days with no check-in; a half day counts 0.5. */
  @ApiProperty({ example: 1.5 })
  daysOnLeave: number;

  /** Days checked in with no check-out. */
  @ApiProperty()
  openDays: number;

  /** Sum of worked minutes over days with a check-out. */
  @ApiProperty()
  workedMinutes: number;

  /** Sum of logged-in minutes over days with a check-out (T-2043). */
  @ApiProperty()
  loggedInMinutes: number;

  /** Break minutes per category over the month (T-2043). */
  @ApiProperty({ type: BreakMinutesResponse })
  breakMinutes: BreakMinutesResponse;

  /** Days that count as a half day because their shortfall was approved (T-1726). */
  @ApiProperty()
  shortfallHalfDays: number;

  /** Checked-out days under the half-day threshold (T-2190, D-22190). */
  @ApiProperty()
  shortDayHalfDays: number;

  /** Days that count as a half day by either rule, each once (T-2190, D-22190). */
  @ApiProperty()
  halfDays: number;

  /** Comp-off earned in the month for work on holidays, in days (T-2190, D-22190). */
  @ApiProperty({ example: 1.5 })
  compOffDays: number;
}

/** One person's month (`GET /attendance/month`). */
export class AttendanceMonthResponse {
  @ApiProperty({ type: String, example: '2026-10' })
  month: string;

  @ApiProperty({ type: PersonSummary })
  person: PersonSummary;

  /** Every calendar day of the month, in order. */
  @ApiProperty({ type: [AttendanceMonthDay] })
  days: AttendanceMonthDay[];

  @ApiProperty({ type: AttendanceMonthSummary })
  summary: AttendanceMonthSummary;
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
