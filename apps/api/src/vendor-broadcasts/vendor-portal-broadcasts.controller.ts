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
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { VendorMainOnly, VendorPortal } from '../auth/audience.decorator.js';
import { CurrentVendor } from '../auth/current-vendor.decorator.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { ListPortalBroadcastsQuery } from './dto/list-vendor-broadcasts.query.js';
import {
  PortalBroadcast,
  PortalBroadcastPage,
} from './dto/vendor-broadcast.response.js';
import { VendorPortalBroadcastsService } from './vendor-portal-broadcasts.service.js';

/**
 * The signed-in vendor's own broadcasts (T-890, D-301). `@VendorPortal()` as for the other portal
 * controllers: a staff session is 401 here; no roles.
 */
@Controller('vendor-portal/broadcasts')
@VendorPortal()
@VendorMainOnly()
@ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
export class VendorPortalBroadcastsController {
  constructor(private readonly broadcasts: VendorPortalBroadcastsService) {}

  @Get()
  @ApiOkResponse({ type: PortalBroadcastPage })
  list(
    @CurrentVendor() vendor: VendorSession,
    @Query() query: ListPortalBroadcastsQuery,
  ): Promise<PortalBroadcastPage> {
    return this.broadcasts.list(vendor, query);
  }

  /** The vendor opened this broadcast: sets its read time once. */
  @Post(':id/seen')
  @HttpCode(200)
  @ApiOkResponse({ type: PortalBroadcast })
  @ApiNotFoundResponse({ description: 'Not found or not sent to you.' })
  seen(
    @CurrentVendor() vendor: VendorSession,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PortalBroadcast> {
    return this.broadcasts.markSeen(vendor, id);
  }
}
