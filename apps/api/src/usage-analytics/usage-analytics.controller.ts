import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { USAGE_ANALYTICS_ROLES } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import {
  PlatformUsagePage,
  UsageAnalyticsResponse,
} from './dto/usage-analytics.response.js';
import { UsageAnalyticsService } from './usage-analytics.service.js';

/** The agency's own usage analytics (T-829, F-096, D-760). Owner only; the agency is the session's, never a parameter. */
@Controller('usage-analytics')
@Roles(...USAGE_ANALYTICS_ROLES)
export class UsageAnalyticsController {
  constructor(private readonly analytics: UsageAnalyticsService) {}

  @Get()
  @ApiOkResponse({ type: UsageAnalyticsResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner reads it.' })
  own(@CurrentUser() user: SessionUser): Promise<UsageAnalyticsResponse> {
    return this.analytics.forAgency(user.agencyId);
  }
}

/**
 * Usage of every agency, for the platform operator (D-761). `@Roles('BOSS')` is the first gate; the service then
 * requires the Owner of the bootstrap agency, so any other Owner is 403 before a query.
 */
@Controller('platform/usage')
@Roles(...USAGE_ANALYTICS_ROLES)
export class PlatformUsageController {
  constructor(private readonly analytics: UsageAnalyticsService) {}

  @Get()
  @ApiOkResponse({ type: PlatformUsagePage })
  @ApiForbiddenResponse({ description: 'Not a platform operator.' })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<PlatformUsagePage> {
    return this.analytics.platformList(user, query);
  }

  @Get(':agencyId')
  @ApiOkResponse({ type: UsageAnalyticsResponse })
  @ApiForbiddenResponse({ description: 'Not a platform operator.' })
  @ApiNotFoundResponse({ description: 'No such agency.' })
  one(
    @CurrentUser() user: SessionUser,
    @Param('agencyId', ParseUUIDPipe) agencyId: string,
  ): Promise<UsageAnalyticsResponse> {
    return this.analytics.platformOne(user, agencyId);
  }
}
