import { Body, Controller, Get, Header, Put } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { VendorPortal } from '../auth/audience.decorator.js';
import { CurrentVendor } from '../auth/current-vendor.decorator.js';
import type { VendorSession } from '../auth/vendor-session.js';
import { PortalUpdateIdentityDto } from '../vendors/dto/vendor-identity.dto.js';
import { PortalIdentityResponse } from '../vendors/dto/vendor-verification.response.js';
import {
  vendorEnteredIdentity,
  VendorIdentityService,
} from '../vendors/vendor-identity.service.js';

/**
 * The vendor's own identity, tax and bank details (T-2340, D-22340): read masked, changed while it has not submitted
 * or a correction is asked. Not marked `@VendorSeatAllowed()`, so a recruiter seat gets 403. The vendor id comes from
 * the session; every write goes through `VendorIdentityService` (encryption, blind index, log row).
 */
@Controller('vendor-portal/identity')
@VendorPortal()
export class VendorPortalIdentityController {
  constructor(private readonly identity: VendorIdentityService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: PortalIdentityResponse })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  @ApiForbiddenResponse({ description: 'Only the main vendor login.' })
  read(
    @CurrentVendor() vendor: VendorSession,
  ): Promise<PortalIdentityResponse> {
    return this.identity.selfRead(vendor);
  }

  @Put()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: PortalIdentityResponse })
  @ApiBadRequestResponse({
    description:
      'A value is not in its format, or the field is not asked of this vendor type.',
  })
  @ApiConflictResponse({
    description:
      'Approved, rejected, or being checked with no correction asked.',
  })
  @ApiUnauthorizedResponse({ description: 'No valid vendor session.' })
  @ApiForbiddenResponse({ description: 'Only the main vendor login.' })
  update(
    @CurrentVendor() vendor: VendorSession,
    @Body() dto: PortalUpdateIdentityDto,
  ): Promise<PortalIdentityResponse> {
    return this.identity.selfUpdate(vendor, vendorEnteredIdentity(dto));
  }
}
