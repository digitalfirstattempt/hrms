import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { RequirePermission } from '../permissions/require-permission.decorator.js';
import {
  ListVendorOnboardingQuery,
  VendorOnboardingTimelineQuery,
} from './dto/vendor-onboarding.dto.js';
import {
  VendorOnboardingDetail,
  VendorOnboardingEventPage,
  VendorOnboardingPage,
} from './dto/vendor-onboarding.response.js';
import { VendorOnboardingService } from './vendor-onboarding.service.js';

/**
 * Vendor onboarding progress tracker (T-878, F-145, D-402 to D-404). Read-only; Owner and Manager. A Manager sees the
 * vendors they manage and the drafts they started, the Owner everything.
 */
@Controller('vendor-onboarding')
export class VendorOnboardingController {
  constructor(private readonly onboarding: VendorOnboardingService) {}

  @Get()
  @RequirePermission('vendor_onboarding', 'view')
  @ApiOkResponse({ type: VendorOnboardingPage })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: ListVendorOnboardingQuery,
  ): Promise<VendorOnboardingPage> {
    return this.onboarding.list(user, query);
  }

  @Get(':vendorId')
  @RequirePermission('vendor_onboarding', 'view')
  @ApiOkResponse({ type: VendorOnboardingDetail })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  detail(
    @CurrentUser() user: SessionUser,
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
  ): Promise<VendorOnboardingDetail> {
    return this.onboarding.detail(user, vendorId);
  }

  @Get(':vendorId/timeline')
  @RequirePermission('vendor_onboarding', 'view')
  @ApiOkResponse({ type: VendorOnboardingEventPage })
  @ApiNotFoundResponse({ description: 'Not found or outside your vendors.' })
  timeline(
    @CurrentUser() user: SessionUser,
    @Param('vendorId', ParseUUIDPipe) vendorId: string,
    @Query() query: VendorOnboardingTimelineQuery,
  ): Promise<VendorOnboardingEventPage> {
    return this.onboarding.timeline(user, vendorId, query);
  }
}
