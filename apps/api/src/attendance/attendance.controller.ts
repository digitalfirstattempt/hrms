import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
} from '@nestjs/swagger';
import { ATTENDANCE_IMPORT_MAX_ROWS } from '@fa/shared';
import { AllowOutsideShift } from '../auth/allow-outside-shift.decorator.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { PassiveRequest } from '../auth/passive-request.decorator.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { PresenceService } from '../presence/presence.service.js';
import { PresencePage } from '../presence/dto/presence.response.js';
import { PresenceQuery } from '../presence/dto/presence.query.js';
import { AttendanceImportInterceptor } from '../candidate-import/import-upload.interceptor.js';
import {
  AttendanceImportService,
  type UploadedCsv,
} from './attendance-import.service.js';
import { AttendanceImportResponse } from './dto/attendance-import.response.js';
import { ImportAttendanceQuery } from './dto/import-attendance.query.js';
import {
  AttendanceExportService,
  type AttendanceCsv,
} from './attendance-export.service.js';
import {
  DayAttendanceExportQuery,
  MonthAttendanceExportQuery,
} from './dto/export-attendance.query.js';
import { attachmentDisposition } from '../common/content-disposition.js';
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

/** A CSV export as a download. */
function csvFile(file: AttendanceCsv): StreamableFile {
  const bytes = Buffer.from(file.csv, 'utf8');
  return new StreamableFile(bytes, {
    type: 'text/csv; charset=utf-8',
    length: bytes.length,
    disposition: attachmentDisposition(file.fileName),
  });
}

/**
 * Attendance (T-402, D-033). Every role checks itself in and out and reads its own days (the
 * `attendance` NavItem is open to all); those routes have no permission. Module `attendance` of the
 * permission builder (T-2125, D-2340): `view` = the team board and presence (default leads,
 * `ATTENDANCE_LEAD_ROLES`), `create` = the CSV import and `export` = the day and month CSVs (default
 * Owner and Manager). Rows follow `attendanceScope`.
 */
@Controller('attendance')
export class AttendanceController {
  constructor(
    private readonly attendance: AttendanceService,
    private readonly imports: AttendanceImportService,
    private readonly exports: AttendanceExportService,
    private readonly presence: PresenceService,
  ) {}

  /** Open after the shift ends too, so the check-out button can show the open day. */
  @Get('today')
  @AllowOutsideShift()
  @ApiOkResponse({ type: TodayAttendanceResponse })
  today(@CurrentUser() user: SessionUser): Promise<TodayAttendanceResponse> {
    return this.attendance.today(user);
  }

  /**
   * Loads attendance days from a CSV (T-1911, D-1911): columns `email`, `date`, `check_in`, optional `check_out`. Owner and
   * Manager, for the people their attendance scope covers; the rest of the file loads when a row is refused.
   * A past day left open takes the file's check-out (T-2190b, D-22190b).
   * `?dryRun=true` (T-2319, D-22319) runs every check and returns the same result without writing a row.
   */
  @Post('import')
  @HttpCode(200)
  @RequirePermission('attendance', 'create')
  @UseInterceptors(AttendanceImportInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    description: `A UTF-8 CSV file, at most ${ATTENDANCE_IMPORT_MAX_ROWS} rows, with a header row naming email, date, check_in and optionally check_out (HH:MM, India time).`,
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOkResponse({ type: AttendanceImportResponse })
  @ApiBadRequestResponse({
    description:
      'No file, an unreadable file, a missing column or too many rows.',
  })
  importDays(
    @CurrentUser() user: SessionUser,
    @UploadedFile() file: UploadedCsv | undefined,
    @Query() query: ImportAttendanceQuery,
  ): Promise<AttendanceImportResponse> {
    return this.imports.run(user, file, query.dryRun === true);
  }

  /**
   * The daily attendance CSV (T-2043, D-2162): one row per active person in the caller's attendance scope on `date`,
   * with check-in and check-out (India time), status, late, logged-in and worked minutes and breaks per category.
   */
  @Get('export/day')
  @RequirePermission('attendance', 'export')
  @ApiProduces('text/csv')
  @ApiOkResponse({
    description: 'The day as a CSV attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiBadRequestResponse({
    description: 'The date is not valid, or too many people are in scope.',
  })
  @ApiForbiddenResponse({ description: 'Your role cannot export attendance.' })
  async exportDay(
    @CurrentUser() user: SessionUser,
    @Query() query: DayAttendanceExportQuery,
  ): Promise<StreamableFile> {
    return csvFile(await this.exports.day(user, query.date));
  }

  /** The monthly attendance CSV (T-2043, D-2162): one row of the month's totals per person in scope. */
  @Get('export/month')
  @RequirePermission('attendance', 'export')
  @ApiProduces('text/csv')
  @ApiOkResponse({
    description: 'The month as a CSV attachment.',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiBadRequestResponse({
    description: 'The month is not valid, or too many people are in scope.',
  })
  @ApiForbiddenResponse({ description: 'Your role cannot export attendance.' })
  async exportMonth(
    @CurrentUser() user: SessionUser,
    @Query() query: MonthAttendanceExportQuery,
  ): Promise<StreamableFile> {
    return csvFile(await this.exports.month(user, query.month));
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
  @RequirePermission('attendance', 'view')
  @ApiOkResponse({ type: PresencePage })
  @ApiForbiddenResponse({ description: 'Only leads see presence.' })
  presenceBoard(
    @CurrentUser() user: SessionUser,
    @Query() query: PresenceQuery,
  ): Promise<PresencePage> {
    return this.presence.list(user, query);
  }

  @Get('team')
  @RequirePermission('attendance', 'view')
  @ApiOkResponse({ type: TeamAttendancePage })
  @ApiForbiddenResponse({ description: 'Only leads see a team board.' })
  team(
    @CurrentUser() user: SessionUser,
    @Query() query: TeamAttendanceQuery,
  ): Promise<TeamAttendancePage> {
    return this.attendance.team(user, query);
  }
}
