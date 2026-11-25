import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { VendorPortal } from '../auth/audience.decorator.js';
import { CurrentVendor } from '../auth/current-vendor.decorator.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { ListPortalNotificationsQuery } from './dto/list-portal-notifications.query.js';
import { PortalNotificationPage } from './dto/portal-notification.response.js';
import { VendorPortalNotificationsService } from './vendor-portal-notifications.service.js';

/** The signed-in vendor's unread portal notices (T-2153, D-22153). Main login only: a recruiter seat is 403. */
@Controller('vendor-portal/notifications')
@VendorPortal()
@ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
@ApiForbiddenResponse({ description: 'A recruiter seat.' })
export class VendorPortalNotificationsController {
  constructor(private readonly notices: VendorPortalNotificationsService) {}

  @Get()
  @ApiOkResponse({ type: PortalNotificationPage })
  list(
    @CurrentVendor() vendor: VendorSession,
    @Query() query: ListPortalNotificationsQuery,
  ): Promise<PortalNotificationPage> {
    return this.notices.list(vendor, query);
  }

  /** The vendor read this notice: sets its read time once. */
  @Post(':id/read')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Marked read.' })
  @ApiNotFoundResponse({ description: 'Not found or not yours.' })
  async read(
    @CurrentVendor() vendor: VendorSession,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.notices.markRead(vendor, id);
  }
}
