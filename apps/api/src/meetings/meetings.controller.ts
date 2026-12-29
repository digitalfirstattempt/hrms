import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import { CreateMeetingDto } from './dto/create-meeting.dto.js';
import { ListMeetingsQuery } from './dto/list-meetings.query.js';
import { MeetingPage, MeetingResponse } from './dto/meeting.response.js';
import { UpdateMeetingDto } from './dto/update-meeting.dto.js';
import { MeetingsService } from './meetings.service.js';

/**
 * Team meetings (T-403). Everyone on the Tasks page sees the meetings in `meetingScope`
 * (recruiters: the ones they are invited to); the Owner, Managers and TLs schedule them.
 */
@Controller('meetings')
export class MeetingsController {
  constructor(private readonly meetings: MeetingsService) {}

  @Get()
  @RequirePermission('meetings', 'view')
  @ApiOkResponse({ type: MeetingPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListMeetingsQuery,
  ): Promise<MeetingPage> {
    return this.meetings.list(user, query);
  }

  @Post()
  @RequirePermission('meetings', 'create')
  @ApiCreatedResponse({ type: MeetingResponse })
  @ApiBadRequestResponse({
    description: 'Invalid input, or someone invited is outside your team.',
  })
  create(
    @CurrentUser() user: SessionUser,
    @Body() body: CreateMeetingDto,
  ): Promise<MeetingResponse> {
    return this.meetings.create(user, body);
  }

  @Patch(':id')
  @RequirePermission('meetings', 'edit')
  @ApiOkResponse({ type: MeetingResponse })
  @ApiBadRequestResponse({
    description: 'Invalid input, or someone invited is outside your team.',
  })
  @ApiForbiddenResponse({ description: 'Only the organiser changes it.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  update(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateMeetingDto,
  ): Promise<MeetingResponse> {
    return this.meetings.update(user, id, body);
  }

  /** Cancels the meeting (archives it). */
  @Post(':id/archive')
  @RequirePermission('meetings', 'delete')
  @HttpCode(200)
  @ApiOkResponse({ type: MeetingResponse })
  @ApiForbiddenResponse({ description: 'Only the organiser cancels it.' })
  @ApiNotFoundResponse({ description: 'Not found or outside your scope.' })
  archive(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<MeetingResponse> {
    return this.meetings.archive(user, id);
  }
}
