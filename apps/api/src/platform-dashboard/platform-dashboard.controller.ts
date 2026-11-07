import { Controller, Get } from '@nestjs/common';
import { ApiForbiddenResponse, ApiOkResponse } from '@nestjs/swagger';
import { AGENCY_REGISTRATION_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PlatformDashboardResponse } from './dto/platform-dashboard.response.js';
import { PlatformDashboardService } from './platform-dashboard.service.js';

/**
 * Super Admin dashboard (T-820, F-087, D-720). `@Roles` lets the Owner role in; the service then refuses an Owner of any
 * other agency (403) before it reads anything.
 */
@Controller('platform-dashboard')
@Roles(...AGENCY_REGISTRATION_ROLES)
export class PlatformDashboardController {
  constructor(private readonly dashboard: PlatformDashboardService) {}

  @Get()
  @ApiOkResponse({ type: PlatformDashboardResponse })
  @ApiForbiddenResponse({
    description: 'Only the Owner of the platform agency.',
  })
  get(@CurrentUser() user: SessionUser): Promise<PlatformDashboardResponse> {
    return this.dashboard.get(user);
  }
}
