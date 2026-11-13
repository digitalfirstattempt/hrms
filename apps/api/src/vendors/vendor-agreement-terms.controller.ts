import { Body, Controller, Get, Post } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import {
  PublishVendorAgreementTermsDto,
  VendorAgreementTermsResponse,
} from './dto/vendor-agreement-terms.dto.js';
import { VendorAgreementTermsService } from './vendor-agreement-terms.service.js';

/**
 * The vendor agreement wording (T-1652, D-1181). The Owner and Manager who add vendors read the version in force;
 * publishing a new version is `@Roles('BOSS')` and then the service requires a platform admin (403 before any query).
 */
@Controller('vendor-agreement-terms')
export class VendorAgreementTermsController {
  constructor(private readonly terms: VendorAgreementTermsService) {}

  @Get('current')
  @Roles('BOSS', 'MANAGER')
  @ApiOkResponse({ type: VendorAgreementTermsResponse })
  current(): Promise<VendorAgreementTermsResponse> {
    return this.terms.current();
  }

  @Post()
  @Roles('BOSS')
  @ApiCreatedResponse({ type: VendorAgreementTermsResponse })
  @ApiForbiddenResponse({ description: 'Not a platform admin.' })
  publish(
    @CurrentUser() user: SessionUser,
    @Body() body: PublishVendorAgreementTermsDto,
  ): Promise<VendorAgreementTermsResponse> {
    return this.terms.publish(user, body);
  }
}
