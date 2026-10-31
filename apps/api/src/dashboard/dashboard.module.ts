import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { DashboardController } from './dashboard.controller.js';
import { DashboardService } from './dashboard.service.js';
import { RevenueController } from './revenue.controller.js';
import { RevenueService } from './revenue.service.js';

/** Role dashboards (T-601, D-036): read-only KPIs over other modules' tables. */
@Module({
  imports: [AppSettingsModule],
  controllers: [DashboardController, RevenueController],
  providers: [DashboardService, RevenueService],
})
export class DashboardModule {}
