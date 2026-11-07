import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { ExtendTrialDto, GrantCompDto } from './dto/platform-plan.dto.js';
import {
  PlatformSubscriptionPage,
  ReactivateAgencyDto,
  SuspendAgencyDto,
} from './dto/agency-access.dto.js';
import { PlatformSubscriptionsService } from './platform-subscriptions.service.js';

/**
 * Platform side of suspension and reactivation (T-826, F-093, D-750): every agency's access state, an explicit suspend
 * and an explicit reactivate. `@Roles('BOSS')` is the first gate; the service then requires `isPlatformOperator`.
 */
@Controller('platform/subscriptions')
@Roles('BOSS')
export class PlatformSubscriptionsController {
  constructor(private readonly platform: PlatformSubscriptionsService) {}

  @Get()
  @ApiOkResponse({ type: PlatformSubscriptionPage })
  @ApiForbiddenResponse({ description: 'Only the platform owner.' })
  list(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<PlatformSubscriptionPage> {
    return this.platform.list(user, query);
  }

  @Post(':agencyId/suspend')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'The agency is suspended.' })
  @ApiForbiddenResponse({ description: 'Only the platform owner.' })
  @ApiNotFoundResponse({ description: 'Agency not found.' })
  @ApiConflictResponse({ description: 'Already suspended.' })
  async suspend(
    @CurrentUser() user: SessionUser,
    @Param('agencyId', ParseUUIDPipe) agencyId: string,
    @Body() body: SuspendAgencyDto,
  ): Promise<void> {
    await this.platform.suspend(user, agencyId, body);
  }

  @Post(':agencyId/reactivate')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'The agency is reactivated.' })
  @ApiForbiddenResponse({ description: 'Only the platform owner.' })
  @ApiNotFoundResponse({ description: 'Agency not found.' })
  @ApiConflictResponse({ description: 'Nothing to reactivate.' })
  async reactivate(
    @CurrentUser() user: SessionUser,
    @Param('agencyId', ParseUUIDPipe) agencyId: string,
    @Body() body: ReactivateAgencyDto,
  ): Promise<void> {
    await this.platform.reactivate(user, agencyId, body);
  }

  @Post(':agencyId/extend-trial')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'The trial is extended.' })
  @ApiForbiddenResponse({ description: 'Only the platform owner.' })
  @ApiNotFoundResponse({ description: 'Agency not found.' })
  @ApiConflictResponse({ description: 'Not on a trial.' })
  async extendTrial(
    @CurrentUser() user: SessionUser,
    @Param('agencyId', ParseUUIDPipe) agencyId: string,
    @Body() body: ExtendTrialDto,
  ): Promise<void> {
    await this.platform.extendTrial(user, agencyId, body);
  }

  @Post(':agencyId/grant-comp')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Free days are added.' })
  @ApiForbiddenResponse({ description: 'Only the platform owner.' })
  @ApiNotFoundResponse({ description: 'Agency not found.' })
  @ApiConflictResponse({ description: 'Not an active subscription.' })
  async grantComp(
    @CurrentUser() user: SessionUser,
    @Param('agencyId', ParseUUIDPipe) agencyId: string,
    @Body() body: GrantCompDto,
  ): Promise<void> {
    await this.platform.grantComp(user, agencyId, body);
  }
}
