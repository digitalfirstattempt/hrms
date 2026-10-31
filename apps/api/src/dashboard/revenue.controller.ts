import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { Roles } from '../auth/roles.decorator.js';
import { RevenueChartResponse } from './dto/revenue.response.js';
import { RevenueService } from './revenue.service.js';

/** The dashboard's revenue chart: the Owner and Managers (T-780, D-114). */
@Controller('dashboard/revenue')
@Roles('BOSS', 'MANAGER')
export class RevenueController {
  constructor(private readonly revenue: RevenueService) {}

  @Get()
  @ApiOkResponse({ type: RevenueChartResponse })
  get(@CurrentUser() user: SessionUser): Promise<RevenueChartResponse> {
    return this.revenue.get(user);
  }
}
