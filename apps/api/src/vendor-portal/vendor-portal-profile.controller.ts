import { Controller, Get } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { VendorPortal } from '../auth/audience.decorator.js';
import { CurrentVendor } from '../auth/current-vendor.decorator.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { PortalProfileResponse } from './dto/portal-profile.response.js';
import { VendorPortalService } from './vendor-portal.service.js';

/**
 * The vendor's own specialties, preferred cities and sourcing capacity, read-only (T-960, D-408).
 * Not marked `@VendorSeatAllowed()`, so a recruiter seat gets 403. The vendor id comes from the session.
 */
@Controller('vendor-portal/profile')
@VendorPortal()
export class VendorPortalProfileController {
  constructor(private readonly portal: VendorPortalService) {}

  @Get()
  @ApiOkResponse({ type: PortalProfileResponse })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  @ApiForbiddenResponse({ description: 'Only the main vendor login.' })
  read(@CurrentVendor() vendor: VendorSession): Promise<PortalProfileResponse> {
    return this.portal.profile(vendor);
  }
}
