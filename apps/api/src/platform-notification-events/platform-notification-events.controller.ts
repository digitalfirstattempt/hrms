import {
  Body,
  Controller,
  Get,
  Param,
  ParseEnumPipe,
  Put,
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
  PlatformNotificationEventListResponse,
  PlatformNotificationEventResponse,
  SetPlatformNotificationEventDto,
} from './dto/platform-notification-event.dto.js';
import { PlatformNotificationEventsService } from './platform-notification-events.service.js';

const KIND_ENUM = Object.fromEntries(NOTIFICATION_KINDS.map((k) => [k, k]));

/** Platform notification events (T-1633, D-1180). `@Roles('BOSS')` is the first gate; the service then requires a platform admin. */
@Controller('platform/notification-events')
@Roles('BOSS')
export class PlatformNotificationEventsController {
  constructor(private readonly events: PlatformNotificationEventsService) {}

  @Get()
  @ApiOkResponse({ type: PlatformNotificationEventListResponse })
  @ApiForbiddenResponse({ description: 'Only a platform admin.' })
  list(
    @CurrentUser() user: SessionUser,
  ): Promise<PlatformNotificationEventListResponse> {
    return this.events.list(user);
  }

  @Put(':kind')
  @ApiParam({ name: 'kind', enum: NOTIFICATION_KINDS })
  @ApiOkResponse({ type: PlatformNotificationEventResponse })
  @ApiForbiddenResponse({ description: 'Only a platform admin.' })
  @ApiBadRequestResponse({ description: 'A required kind cannot be off.' })
  set(
    @CurrentUser() user: SessionUser,
    @Param('kind', new ParseEnumPipe(KIND_ENUM)) kind: NotificationKind,
    @Body() body: SetPlatformNotificationEventDto,
  ): Promise<PlatformNotificationEventResponse> {
    return this.events.set(user, kind, body);
  }
}
