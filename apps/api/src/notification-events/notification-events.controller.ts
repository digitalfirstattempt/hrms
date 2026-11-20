import {
  Body,
  Controller,
  Get,
  Param,
  ParseEnumPipe,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiParam,
} from '@nestjs/swagger';
import { NOTIFICATION_KINDS, type NotificationKind } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import {
  ListNotificationEmailsQuery,
  NotificationEmailLogPage,
} from './dto/notification-email-log.dto.js';
import {
  NotificationEventListResponse,
  NotificationEventResponse,
  SetNotificationEventDto,
} from './dto/notification-event.dto.js';
import { NotificationEventsService } from './notification-events.service.js';

const KIND_ENUM = Object.fromEntries(NOTIFICATION_KINDS.map((k) => [k, k]));

/** Delivery rules per notification kind (T-2148, D-2148): the agency Owner only (`NOTIFICATION_EVENT_ROLES`). */
@Controller('notification-events')
@Roles('BOSS')
export class NotificationEventsController {
  constructor(private readonly events: NotificationEventsService) {}

  @Get()
  @ApiOkResponse({ type: NotificationEventListResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner.' })
  list(
    @CurrentUser() user: SessionUser,
  ): Promise<NotificationEventListResponse> {
    return this.events.list(user);
  }

  /** The send log of the agency's notification emails (T-2168, D-2168). */
  @Get('emails')
  @ApiOkResponse({ type: NotificationEmailLogPage })
  @ApiForbiddenResponse({ description: 'Only the Owner.' })
  @ApiBadRequestResponse({ description: 'Invalid filter.' })
  emails(
    @CurrentUser() user: SessionUser,
    @Query() query: ListNotificationEmailsQuery,
  ): Promise<NotificationEmailLogPage> {
    return this.events.emails(user, query);
  }

  @Put(':kind')
  @ApiParam({ name: 'kind', enum: NOTIFICATION_KINDS })
  @ApiOkResponse({ type: NotificationEventResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner.' })
  @ApiBadRequestResponse({
    description:
      'Invalid rule: a required kind off in-app, a reminder without email, or a person outside the agency.',
  })
  set(
    @CurrentUser() user: SessionUser,
    @Param('kind', new ParseEnumPipe(KIND_ENUM)) kind: NotificationKind,
    @Body() body: SetNotificationEventDto,
  ): Promise<NotificationEventResponse> {
    return this.events.set(user, kind, body);
  }
}
