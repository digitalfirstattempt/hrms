import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { SessionUser } from '../auth/dto/session-user.response.js';
import { DashboardService } from './dashboard.service.js';
import { DashboardResponse } from './dto/dashboard.response.js';

/** Open to every signed-in role: the tiles and their scope follow the caller's role. */
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  @ApiOkResponse({ type: DashboardResponse })
  get(@CurrentUser() user: SessionUser): Promise<DashboardResponse> {
    return this.dashboard.get(user);
  }
}
