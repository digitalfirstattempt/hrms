import { Body, Controller, Get, Put, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { APP_SETTINGS_ROLES, MANAGEMENT_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import {
  DefaultOnboardingOwnerResponse,
  OnboardingOwnerOptionPage,
  OnboardingOwnerOptionsQuery,
  SetDefaultOnboardingOwnerDto,
} from './dto/onboarding-owner.dto.js';
import { OnboardingOwnerService } from './onboarding-owner.service.js';

/**
 * Onboarding owners (T-1715, D-2191). The agency's default is the Owner's (like Settings); the choices are read by the
 * people who write clients (Owner, Manager), a Manager only for their own clients.
 */
@Controller('onboarding-owner')
export class OnboardingOwnerController {
  constructor(private readonly owners: OnboardingOwnerService) {}

  @Get()
  @Roles(...APP_SETTINGS_ROLES)
  @ApiOkResponse({ type: DefaultOnboardingOwnerResponse })
  getDefault(
    @CurrentUser() user: SessionUser,
  ): Promise<DefaultOnboardingOwnerResponse> {
    return this.owners.getDefault(user);
  }

  @Put()
  @Roles(...APP_SETTINGS_ROLES)
  @ApiOkResponse({ type: DefaultOnboardingOwnerResponse })
  @ApiBadRequestResponse({
    description: 'Not an active Owner, Manager or Team Lead.',
  })
  setDefault(
    @CurrentUser() user: SessionUser,
    @Body() body: SetDefaultOnboardingOwnerDto,
  ): Promise<DefaultOnboardingOwnerResponse> {
    return this.owners.setDefault(user, body.userId);
  }

  @Get('options')
  @Roles(...MANAGEMENT_ROLES)
  @ApiOkResponse({ type: OnboardingOwnerOptionPage })
  @ApiForbiddenResponse({
    description: "A Manager asking for another Manager's people.",
  })
  options(
    @CurrentUser() user: SessionUser,
    @Query() query: OnboardingOwnerOptionsQuery,
  ): Promise<OnboardingOwnerOptionPage> {
    return this.owners.options(user, query);
  }
}
