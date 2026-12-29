import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { VendorPortal, VendorSeatAllowed } from '../auth/audience.decorator.js';
import { CurrentVendor } from '../auth/current-vendor.decorator.js';
import type { VendorSession } from '../auth/vendor-session.js';
import {
  VendorTrendsQuery,
  VendorTrendsResponse,
} from './dto/vendor-trends.dto.js';
import { VendorPortalTrendsService } from './vendor-portal-trends.service.js';

/**
 * The vendor dashboard's charts (T-2375d, D-22427): read only, the signed-in login's own candidates. A recruiter seat
 * may read it and counts only what it added, like My submissions.
 */
@Controller('vendor-portal/trends')
@VendorPortal()
@VendorSeatAllowed()
export class VendorPortalTrendsController {
  constructor(private readonly trends: VendorPortalTrendsService) {}

  @Get()
  @ApiOkResponse({ type: VendorTrendsResponse })
  @ApiBadRequestResponse({ description: 'The period is not 3, 6 or 12.' })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  get(
    @CurrentVendor() vendor: VendorSession,
    @Query() query: VendorTrendsQuery,
  ): Promise<VendorTrendsResponse> {
    return this.trends.get(vendor, query.months);
  }
}
