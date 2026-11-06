import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { VendorMainOnly, VendorPortal } from '../auth/audience.decorator.js';
import { CurrentVendor } from '../auth/current-vendor.decorator.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { PortalVerificationResponse } from '../vendors/dto/vendor-verification.response.js';
import { VendorPortalService } from './vendor-portal.service.js';

/** The vendor's own onboarding review, read-only (T-846, D-296). */
@Controller('vendor-portal/verification')
@VendorPortal()
@VendorMainOnly()
export class VendorPortalVerificationController {
  constructor(private readonly portal: VendorPortalService) {}

  @Get()
  @ApiOkResponse({ type: PortalVerificationResponse })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  read(
    @CurrentVendor() vendor: VendorSession,
  ): Promise<PortalVerificationResponse> {
    return this.portal.verification(vendor);
  }
}
