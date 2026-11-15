import { Body, Controller, Get, Post } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { VendorPortal } from '../auth/audience.decorator.js';
import { CurrentVendor } from '../auth/current-vendor.decorator.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { AcceptVendorAgreementDto } from '../vendors/dto/vendor-agreement-terms.dto.js';
import { VendorAgreementTermsService } from '../vendors/vendor-agreement-terms.service.js';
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
  constructor(
    private readonly portal: VendorPortalService,
    private readonly terms: VendorAgreementTermsService,
  ) {}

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

  /** The vendor accepts the agreement in force itself (T-1718, D-1718). Main login only; the vendor comes from the session. */
  @Post('agreement')
  @ApiCreatedResponse({ type: PortalAgreementResponse })
  @ApiConflictResponse({ description: 'The version in force changed.' })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  @ApiForbiddenResponse({ description: 'Only the main vendor login.' })
  async accept(
    @CurrentVendor() vendor: VendorSession,
    @Body() dto: AcceptVendorAgreementDto,
  ): Promise<PortalAgreementResponse> {
    await this.terms.acceptAsVendor(vendor, dto.version);
    return this.portal.agreement(vendor);
  }
}
