import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { ATTENDANCE_LEAD_ROLES } from '@fa/shared';
import { AllowOutsideShift } from '../auth/allow-outside-shift.decorator.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { PassiveRequest } from '../auth/passive-request.decorator.js';
import { Roles } from '../auth/roles.decorator.js';
import { PresenceService } from '../presence/presence.service.js';
import { PresencePage } from '../presence/dto/presence.response.js';
import { PresenceQuery } from '../presence/dto/presence.query.js';
import { AttendanceService } from './attendance.service.js';
import {
  AttendanceMonthResponse,
  AttendancePage,
  TeamAttendancePage,
  TodayAttendanceResponse,
} from './dto/attendance.response.js';
import { IdleBreakDto } from './dto/idle-break.dto.js';
import { StartBreakDto } from './dto/shortfall.dto.js';
import { MonthAttendanceQuery } from './dto/month-attendance.query.js';
import {
  ListAttendanceQuery,
  TeamAttendanceQuery,
} from './dto/list-attendance.query.js';

/**
 * Attendance (T-402, D-033). Every role checks itself in and out and reads its own days (the
 * `attendance` NavItem is open to all); leads (`ATTENDANCE_LEAD_ROLES`) also see their people's.
 * Rows follow `attendanceScope`.
 */
@Controller('attendance')
export class AttendanceController {
  constructor(
    private readonly attendance: AttendanceService,
    private readonly presence: PresenceService,
  ) {}

  /** Open after the shift ends too, so the check-out button can show the open day. */
  @Get('today')
  @AllowOutsideShift()
  @ApiOkResponse({ type: TodayAttendanceResponse })
  today(@CurrentUser() user: SessionUser): Promise<TodayAttendanceResponse> {
    return this.attendance.today(user);
  }

  @Post('check-in')
  @HttpCode(200)
  @ApiOkResponse({ type: TodayAttendanceResponse })
  @ApiConflictResponse({ description: 'Already checked in today.' })
  checkIn(@CurrentUser() user: SessionUser): Promise<TodayAttendanceResponse> {
    return this.attendance.checkIn(user);
  }

  /**
   * Open after the shift ends (D-028): a person who forgot to check out inside the window must
   * still be able to close the day. Check-in stays inside the shift.
   */
  @Post('check-out')
  @AllowOutsideShift()
  @HttpCode(200)
  @ApiOkResponse({ type: TodayAttendanceResponse })
  @ApiConflictResponse({ description: 'Not checked in, or already out.' })
  checkOut(@CurrentUser() user: SessionUser): Promise<TodayAttendanceResponse> {
    return this.attendance.checkOut(user);
  }

  /** Breaks (T-798, D-132): the person's own, inside a day they are checked in. */
  @Post('break/start')
  @HttpCode(200)
  @ApiOkResponse({ type: TodayAttendanceResponse })
  @ApiConflictResponse({
    description: 'Not checked in, or already on a break.',
  })
  startBreak(
    @CurrentUser() user: SessionUser,
    @Body() body: StartBreakDto,
  ): Promise<TodayAttendanceResponse> {
    return this.attendance.startBreak(user, new Date(), body.category);
  }

  /**
   * An automatic break after idle time (T-818, D-156). Passive: the browser sends it while the
   * person is away, so it must not count as activity.
   */
  @Post('idle')
  @PassiveRequest()
  @HttpCode(200)
  @ApiOkResponse({ type: TodayAttendanceResponse })
  @ApiConflictResponse({
    description: 'Not checked in, or already on a break.',
  })
  idle(
    @CurrentUser() user: SessionUser,
    @Body() body: IdleBreakDto,
  ): Promise<TodayAttendanceResponse> {
    return this.attendance.startIdleBreak(user, new Date(body.idleSince));
  }

  /** Open after the shift ends, like check-out, so a break left open can be closed. */
  @Post('break/end')
  @AllowOutsideShift()
  @HttpCode(200)
  @ApiOkResponse({ type: TodayAttendanceResponse })
  @ApiConflictResponse({ description: 'Not on a break.' })
  endBreak(@CurrentUser() user: SessionUser): Promise<TodayAttendanceResponse> {
    return this.attendance.endBreak(user);
  }

  @Get()
  @ApiOkResponse({ type: AttendancePage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListAttendanceQuery,
  ): Promise<AttendancePage> {
    return this.attendance.list(user, query);
  }

  /**
   * One person's calendar month. Not paginated: the response is bounded to the month's 28 to 31
   * days (D-035).
   */
  @Get('month')
  @ApiOkResponse({ type: AttendanceMonthResponse })
  @ApiNotFoundResponse({ description: 'The person is outside your scope.' })
  month(
    @CurrentUser() user: SessionUser,
    @Query() query: MonthAttendanceQuery,
  ): Promise<AttendanceMonthResponse> {
    return this.attendance.month(user, query);
  }

  /**
   * Who is online, idle or on break right now (T-798, F-054, D-132), for the people in the caller's
   * attendance scope. Polled by the web board, so it is not activity itself.
   */
  @Get('presence')
  @PassiveRequest()
  @Roles(...ATTENDANCE_LEAD_ROLES)
  @ApiOkResponse({ type: PresencePage })
  @ApiForbiddenResponse({ description: 'Only leads see presence.' })
  presenceBoard(
    @CurrentUser() user: SessionUser,
    @Query() query: PresenceQuery,
  ): Promise<PresencePage> {
    return this.presence.list(user, query);
  }

  @Get('team')
  @Roles(...ATTENDANCE_LEAD_ROLES)
  @ApiOkResponse({ type: TeamAttendancePage })
  @ApiForbiddenResponse({ description: 'Only leads see a team board.' })
  team(
    @CurrentUser() user: SessionUser,
    @Query() query: TeamAttendanceQuery,
  ): Promise<TeamAttendancePage> {
    return this.attendance.team(user, query);
  }
}
