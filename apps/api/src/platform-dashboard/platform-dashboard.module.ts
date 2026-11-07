import { Module } from '@nestjs/common';
import { PlatformDashboardController } from './platform-dashboard.controller.js';
import { PlatformDashboardService } from './platform-dashboard.service.js';

/** Super Admin dashboard (T-820, F-087, D-720): read-only numbers across agencies for the platform operator. */
@Module({
  controllers: [PlatformDashboardController],
  providers: [PlatformDashboardService],
})
export class PlatformDashboardModule {}
