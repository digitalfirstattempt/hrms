import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { PassiveRequest } from '../auth/passive-request.decorator.js';
import { ListNotificationsQuery } from './dto/list-notifications.query.js';
import {
  NotificationCount,
  NotificationPage,
  NotificationResponse,
} from './dto/notification.response.js';
import { NotificationsService } from './notifications.service.js';

/**
 * The signed-in user's own in-app notifications (T-403, D-019). No `@Roles`: every role has the
 * topbar bell, and each person only ever reaches their own rows.
 */
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOkResponse({ type: NotificationPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListNotificationsQuery,
  ): Promise<NotificationPage> {
    return this.notifications.list(user, query);
  }

  /** Polled by the bell on a timer, so it is not activity (T-798). */
  @Get('unread-count')
  @PassiveRequest()
  @ApiOkResponse({ type: NotificationCount })
  unreadCount(@CurrentUser() user: SessionUser): Promise<NotificationCount> {
    return this.notifications.unreadCount(user);
  }

  /** Marks every unread notification read; the body says how many changed. */
  @Post('read-all')
  @HttpCode(200)
  @ApiOkResponse({ type: NotificationCount })
  markAllRead(@CurrentUser() user: SessionUser): Promise<NotificationCount> {
    return this.notifications.markAllRead(user);
  }

  @Post(':id/read')
  @HttpCode(200)
  @ApiOkResponse({ type: NotificationResponse })
  @ApiNotFoundResponse({ description: 'Not found or not yours.' })
  markRead(
    @CurrentUser() user: SessionUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<NotificationResponse> {
    return this.notifications.markRead(user, id);
  }
}
