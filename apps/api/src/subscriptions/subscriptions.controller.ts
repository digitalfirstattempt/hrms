import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
} from '@nestjs/swagger';
import { ROLES, SUBSCRIPTION_ROLES, canManageSubscription } from '@fa/shared';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { PaginationQuery } from '../common/pagination.query.js';
import { AgencyAccessService, AllowWhenLapsed } from './agency-access.js';
import { AgencyAccessResponse } from './dto/agency-access.dto.js';
import { ChoosePlanDto } from './dto/choose-plan.dto.js';
import {
  SubscriptionChangePage,
  SubscriptionPlanList,
  SubscriptionResponse,
} from './dto/subscription.response.js';
import { SubscriptionsService } from './subscriptions.service.js';

/**
 * The agency's own subscription (T-823, F-090, D-680). Owner of the agency only; the agency is the session's, never a
 * parameter. Every action answers the subscription as it is afterwards. `@AllowWhenLapsed()`: the Owner can always
 * reach it, to renew and reactivate (T-826, D-750).
 */
@Controller('subscription')
@Roles(...SUBSCRIPTION_ROLES)
@AllowWhenLapsed()
export class SubscriptionsController {
  constructor(
    private readonly subscriptions: SubscriptionsService,
    private readonly access: AgencyAccessService,
  ) {}

  /** The agency's access state (T-826, D-750), for every role: the shell shows its banner or full-screen message. */
  @Get('access')
  @Roles(...ROLES)
  @ApiOkResponse({ type: AgencyAccessResponse })
  async accessState(
    @CurrentUser() user: SessionUser,
  ): Promise<AgencyAccessResponse> {
    const a = await this.access.of(user.agencyId, new Date(), user.id);
    return {
      state: a.state,
      notice: a.notice,
      periodEnd: a.periodEnd?.toISOString() ?? null,
      nextStateAt: a.nextStateAt?.toISOString() ?? null,
      nextState: a.nextState,
      canManageSubscription: canManageSubscription(user.role),
    };
  }

  @Get()
  @ApiOkResponse({ type: SubscriptionResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner reads it.' })
  current(@CurrentUser() user: SessionUser): Promise<SubscriptionResponse> {
    return this.subscriptions.current(user);
  }

  @Get('plans')
  @ApiOkResponse({ type: SubscriptionPlanList })
  @ApiForbiddenResponse({ description: 'Only the Owner reads them.' })
  plans(): Promise<SubscriptionPlanList> {
    return this.subscriptions.plans();
  }

  @Get('changes')
  @ApiOkResponse({ type: SubscriptionChangePage })
  @ApiForbiddenResponse({ description: 'Only the Owner reads them.' })
  changes(
    @CurrentUser() user: SessionUser,
    @Query() query: PaginationQuery,
  ): Promise<SubscriptionChangePage> {
    return this.subscriptions.changes(user, query);
  }

  @Post('subscribe')
  @HttpCode(200)
  @ApiOkResponse({ type: SubscriptionResponse })
  @ApiBadRequestResponse({ description: 'Invalid input or unknown plan.' })
  @ApiForbiddenResponse({ description: 'Only the Owner subscribes.' })
  @ApiConflictResponse({ description: 'Already subscribed.' })
  subscribe(
    @CurrentUser() user: SessionUser,
    @Body() body: ChoosePlanDto,
  ): Promise<SubscriptionResponse> {
    return this.subscriptions.subscribe(user, body);
  }

  @Post('change')
  @HttpCode(200)
  @ApiOkResponse({ type: SubscriptionResponse })
  @ApiBadRequestResponse({ description: 'Invalid input or unknown plan.' })
  @ApiForbiddenResponse({ description: 'Only the Owner changes the plan.' })
  @ApiConflictResponse({
    description: 'No active subscription, or nothing would change.',
  })
  change(
    @CurrentUser() user: SessionUser,
    @Body() body: ChoosePlanDto,
  ): Promise<SubscriptionResponse> {
    return this.subscriptions.change(user, body);
  }

  @Post('cancel')
  @HttpCode(200)
  @ApiOkResponse({ type: SubscriptionResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner cancels.' })
  @ApiConflictResponse({ description: 'Nothing to cancel.' })
  cancel(@CurrentUser() user: SessionUser): Promise<SubscriptionResponse> {
    return this.subscriptions.cancel(user);
  }

  @Post('resume')
  @HttpCode(200)
  @ApiOkResponse({ type: SubscriptionResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner resumes.' })
  @ApiConflictResponse({ description: 'No cancellation to withdraw.' })
  resume(@CurrentUser() user: SessionUser): Promise<SubscriptionResponse> {
    return this.subscriptions.resume(user);
  }

  @Post('renew')
  @HttpCode(200)
  @ApiOkResponse({ type: SubscriptionResponse })
  @ApiForbiddenResponse({ description: 'Only the Owner renews.' })
  @ApiConflictResponse({
    description: 'Not active, cancelling, or too early to renew.',
  })
  renew(@CurrentUser() user: SessionUser): Promise<SubscriptionResponse> {
    return this.subscriptions.renew(user);
  }
}
