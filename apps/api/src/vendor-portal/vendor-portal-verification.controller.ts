import { Controller, Get, Post } from '@nestjs/common';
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
import { PortalVerificationResponse } from '../vendors/dto/vendor-verification.response.js';
import { VendorPortalService } from './vendor-portal.service.js';

/** The vendor's own onboarding review (T-846, D-296) and its Submit for approval (T-2067, D-2290). Main login only. */
@Controller('vendor-portal/verification')
@VendorPortal()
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

  /** Moves a Not submitted vendor to Pending review once its documents are in and the agreement is accepted (T-2067, D-2290). */
  @Post('submit')
  @ApiCreatedResponse({ type: PortalVerificationResponse })
  @ApiConflictResponse({
    description:
      'Already submitted, a required document is missing, or the agreement in force is not accepted.',
  })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  @ApiForbiddenResponse({ description: 'Only the main vendor login.' })
  submit(
    @CurrentVendor() vendor: VendorSession,
  ): Promise<PortalVerificationResponse> {
    return this.portal.submitForApproval(vendor);
  }
}
