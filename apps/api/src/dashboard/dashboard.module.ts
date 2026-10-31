import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { ActivityController } from './activity.controller.js';
import { ActivityService } from './activity.service.js';
import { DashboardController } from './dashboard.controller.js';
import { DashboardService } from './dashboard.service.js';
import { RevenueController } from './revenue.controller.js';
import { RevenueService } from './revenue.service.js';
import { TeamPerformersController } from './team-performers.controller.js';
import { TeamPerformersService } from './team-performers.service.js';

/** Role dashboards (T-601, D-036): read-only KPIs over other modules' tables. */
@Module({
  imports: [AppSettingsModule],
  controllers: [
    DashboardController,
    ActivityController,
    RevenueController,
    TeamPerformersController,
  ],
  providers: [
    DashboardService,
    ActivityService,
    RevenueService,
    TeamPerformersService,
  ],
})
export class DashboardModule {}
