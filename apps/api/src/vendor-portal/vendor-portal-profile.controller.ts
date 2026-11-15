import { Controller, Get } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { VendorPortal } from '../auth/audience.decorator.js';
import { CurrentVendor } from '../auth/current-vendor.decorator.js';
import type { VendorSession } from '../auth/vendor-session.js';
import {
  PortalAgreementResponse,
  PortalProfileResponse,
} from './dto/portal-profile.response.js';
import { VendorPortalService } from './vendor-portal.service.js';

/**
 * The vendor's own specialties, preferred cities and sourcing capacity, read-only (T-960, D-408).
 * Not marked `@VendorSeatAllowed()`, so a recruiter seat gets 403. The vendor id comes from the session.
 */
@Controller('vendor-portal')
@VendorPortal()
export class VendorPortalProfileController {
  constructor(private readonly portal: VendorPortalService) {}

  @Get('profile')
  @ApiOkResponse({ type: PortalProfileResponse })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  @ApiForbiddenResponse({ description: 'Only the main vendor login.' })
  read(@CurrentVendor() vendor: VendorSession): Promise<PortalProfileResponse> {
    return this.portal.profile(vendor);
  }

  /** The agreement in force and whether this vendor accepted it (T-1717, D-1710). */
  @Get('agreement')
  @ApiOkResponse({ type: PortalAgreementResponse })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  @ApiForbiddenResponse({ description: 'Only the main vendor login.' })
  agreement(
    @CurrentVendor() vendor: VendorSession,
  ): Promise<PortalAgreementResponse> {
    return this.portal.agreement(vendor);
  }
}
