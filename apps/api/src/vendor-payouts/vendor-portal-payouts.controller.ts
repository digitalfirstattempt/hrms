import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { VendorMainOnly, VendorPortal } from '../auth/audience.decorator.js';
import { CurrentVendor } from '../auth/current-vendor.decorator.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { PortalPayoutPage } from './dto/vendor-payout.response.js';
import { VendorPortalPayoutsService } from './vendor-portal-payouts.service.js';

/**
 * The signed-in vendor's own payouts (T-702, D-041, D-100), read only. `@VendorPortal()` as for the
 * other portal controllers: a staff session is 401 here and a vendor session is 401 on every staff
 * route; no roles. The vendor id comes from the session, never from the request.
 */
@Controller('vendor-portal/payouts')
@VendorPortal()
@VendorMainOnly()
export class VendorPortalPayoutsController {
  constructor(private readonly payouts: VendorPortalPayoutsService) {}

  @Get()
  @ApiOkResponse({ type: PortalPayoutPage })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  list(
    @CurrentVendor() vendor: VendorSession,
    @Query() query: PaginationQuery,
  ): Promise<PortalPayoutPage> {
    return this.payouts.list(vendor, query);
  }
}
