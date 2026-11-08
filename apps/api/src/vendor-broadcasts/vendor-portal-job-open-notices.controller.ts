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
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { VendorPortal } from '../auth/audience.decorator.js';
import { CurrentVendor } from '../auth/current-vendor.decorator.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { PortalJobOpenNoticePage } from './dto/job-open-notice.response.js';
import { VendorPortalJobOpenNoticesService } from './vendor-portal-job-open-notices.service.js';

/** The signed-in vendor's "job now open to you" notices (T-1111, D-925). Main login only, like broadcasts. */
@Controller('vendor-portal/job-open-notices')
@VendorPortal()
@ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
export class VendorPortalJobOpenNoticesController {
  constructor(private readonly notices: VendorPortalJobOpenNoticesService) {}

  @Get()
  @ApiOkResponse({ type: PortalJobOpenNoticePage })
  list(
    @CurrentVendor() vendor: VendorSession,
    @Query() query: PaginationQuery,
  ): Promise<PortalJobOpenNoticePage> {
    return this.notices.list(vendor, query);
  }

  /** The vendor read this notice: sets its read time once. */
  @Post(':id/seen')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Marked seen.' })
  @ApiNotFoundResponse({ description: 'Not found or not yours.' })
  async seen(
    @CurrentVendor() vendor: VendorSession,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.notices.markSeen(vendor, id);
  }
}
