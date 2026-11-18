import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { SCHEDULE_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import {
  CreateScheduledReportDto,
  ScheduleRecipientsQuery,
} from './dto/create-scheduled-report.dto.js';
import {
  ScheduleRecipientPage,
  ScheduledReportPage,
  ScheduledReportResponse,
} from './dto/scheduled-report.response.js';
import { ScheduledReportsService } from './scheduled-reports.service.js';

/**
 * Scheduled report emails (T-811, F-075): the Owner (every schedule) and Managers (their own). The
 * report is built and mailed by the runner, never by these routes.
 */
@Controller('scheduled-reports')
@Roles(...SCHEDULE_ROLES)
export class ScheduledReportsController {
  constructor(private readonly schedules: ScheduledReportsService) {}

  @Get()
  @ApiOkResponse({ type: ScheduledReportPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<ScheduledReportPage> {
    return this.schedules.list(user, query);
  }

  @Get('recipients')
  @ApiOkResponse({ type: ScheduleRecipientPage })
  recipients(
    @CurrentUser() user: SessionUser,
    @Query() query: ScheduleRecipientsQuery,
  ): Promise<ScheduleRecipientPage> {
    return this.schedules.recipientOptions(user, query);
  }

  @Post()
  @ApiCreatedResponse({ type: ScheduledReportResponse })
  @ApiBadRequestResponse({
    description:
      'The report, filter, day, time or people are not valid, or a person cannot get reports from you.',
  })
  @ApiForbiddenResponse({ description: 'Your role cannot open this report.' })
  create(
    @CurrentUser() user: SessionUser,
    @Body() dto: CreateScheduledReportDto,
  ): Promise<ScheduledReportResponse> {
    return this.schedules.create(user, dto);
  }

  @Post(':id/pause')
  @HttpCode(200)
  @ApiOkResponse({ type: ScheduledReportResponse })
  @ApiNotFoundResponse({ description: 'This schedule was not found.' })
  @ApiConflictResponse({ description: 'The schedule is already paused.' })
  pause(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ScheduledReportResponse> {
    return this.schedules.pause(user, id);
  }

  @Post(':id/resume')
  @HttpCode(200)
  @ApiOkResponse({ type: ScheduledReportResponse })
  @ApiNotFoundResponse({ description: 'This schedule was not found.' })
  @ApiConflictResponse({ description: 'The schedule is not paused.' })
  resume(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ScheduledReportResponse> {
    return this.schedules.resume(user, id);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @ApiOkResponse({ type: ScheduledReportResponse })
  @ApiNotFoundResponse({ description: 'This schedule was not found.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ScheduledReportResponse> {
    return this.schedules.remove(user, id);
  }
}
