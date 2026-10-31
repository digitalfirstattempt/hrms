import { Module } from '@nestjs/common';
import { DashboardController } from './dashboard.controller.js';
import { DashboardService } from './dashboard.service.js';
import { TeamPerformersController } from './team-performers.controller.js';
import { TeamPerformersService } from './team-performers.service.js';

/** Role dashboards (T-601, D-036): read-only KPIs over other modules' tables. */
@Module({
  controllers: [DashboardController, TeamPerformersController],
  providers: [DashboardService, TeamPerformersService],
})
export class DashboardModule {}
