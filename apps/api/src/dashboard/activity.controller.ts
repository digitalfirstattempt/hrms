import { ACTIVITY_FEED_ROLES } from '@fa/shared';
import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { ActivityService } from './activity.service.js';
import { ActivityFeedResponse } from './dto/activity.response.js';

/** The Owner's and Managers' "Live activity" card (T-792, F-016). */
@Controller('dashboard/activity')
@Roles(...ACTIVITY_FEED_ROLES)
export class ActivityController {
  constructor(private readonly activity: ActivityService) {}

  @Get()
  @ApiOkResponse({ type: ActivityFeedResponse })
  get(@CurrentUser() user: SessionUser): Promise<ActivityFeedResponse> {
    return this.activity.get(user);
  }
}
