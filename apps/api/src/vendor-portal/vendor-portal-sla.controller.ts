import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { VendorPortal, VendorSeatAllowed } from '../auth/audience.decorator.js';
import { CurrentVendor } from '../auth/current-vendor.decorator.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { ListVendorSlaQuery, VendorSlaPage } from './dto/vendor-sla.dto.js';
import { VendorPortalSlaService } from './vendor-portal-sla.service.js';

/**
 * The vendor's turnaround view (T-1906, D-1736): read only, its own candidates only. A recruiter seat may read it
 * (it sees only what it added). The staff tracker stays `GET /sla`.
 */
@Controller('vendor-portal/sla')
@VendorPortal()
@VendorSeatAllowed()
export class VendorPortalSlaController {
  constructor(private readonly sla: VendorPortalSlaService) {}

  @Get()
  @ApiOkResponse({ type: VendorSlaPage })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  list(
    @CurrentVendor() vendor: VendorSession,
    @Query() query: ListVendorSlaQuery,
  ): Promise<VendorSlaPage> {
    return this.sla.list(vendor, query);
  }
}
