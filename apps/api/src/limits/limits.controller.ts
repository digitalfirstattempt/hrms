import { Controller, Get } from '@nestjs/common';
import { ApiForbiddenResponse, ApiOkResponse } from '@nestjs/swagger';
import { SUBSCRIPTION_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { UsageResponse } from './dto/usage.response.js';
import { LimitsService } from './limits.service.js';

/** The agency's own usage against its plan (T-824, F-091, D-730). Owner only; the agency is the session's. */
@Controller('subscription/usage')
@Roles(...SUBSCRIPTION_ROLES)
export class LimitsController {
  constructor(private readonly limits: LimitsService) {}

  @Get()
  @ApiOkResponse({ type: UsageResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner reads it.' })
  usage(@CurrentUser() user: SessionUser): Promise<UsageResponse> {
    return this.limits.snapshot(user.agencyId);
  }
}
