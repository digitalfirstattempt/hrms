import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { DashboardTrendsResponse } from './dto/trends.response.js';
import { TrendsService } from './trends.service.js';

/** The dashboard's six-month trend: every role, each over its own data scope (T-808). */
@Controller('dashboard/trends')
export class TrendsController {
  constructor(private readonly trends: TrendsService) {}

  @Get()
  @ApiOkResponse({ type: DashboardTrendsResponse })
  get(@CurrentUser() user: SessionUser): Promise<DashboardTrendsResponse> {
    return this.trends.get(user);
  }
}
