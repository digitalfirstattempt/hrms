import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { PermissionsModule } from '../permissions/permissions.module.js';
import { ActivityController } from './activity.controller.js';
import { ActivityService } from './activity.service.js';
import { DashboardController } from './dashboard.controller.js';
import { DashboardService } from './dashboard.service.js';
import { MyVendorsController } from './my-vendors.controller.js';
import { MyVendorsService } from './my-vendors.service.js';
import { RecruiterConversionController } from './recruiter-conversion.controller.js';
import { RecruiterConversionService } from './recruiter-conversion.service.js';
import { RevenueController } from './revenue.controller.js';
import { RevenueService } from './revenue.service.js';
import { TeamPerformersController } from './team-performers.controller.js';
import { TeamPerformersService } from './team-performers.service.js';
import { TrendsController } from './trends.controller.js';
import { TrendsService } from './trends.service.js';

/** Role dashboards (T-601, D-036): read-only KPIs over other modules' tables. */
@Module({
  imports: [AppSettingsModule, PermissionsModule],
  controllers: [
    DashboardController,
    ActivityController,
    RevenueController,
    TeamPerformersController,
    MyVendorsController,
    RecruiterConversionController,
    TrendsController,
  ],
  providers: [
    DashboardService,
    ActivityService,
    RevenueService,
    TeamPerformersService,
    MyVendorsService,
    RecruiterConversionService,
    TrendsService,
  ],
})
export class DashboardModule {}
