import { Module } from '@nestjs/common';
import { LimitsModule } from '../limits/limits.module.js';
import {
  PlatformUsageController,
  UsageAnalyticsController,
} from './usage-analytics.controller.js';
import { UsageAnalyticsService } from './usage-analytics.service.js';

/** Agency usage analytics (T-829, F-096, D-760 to D-764): derived reads over the T-824 counters and the modules' own rows. */
@Module({
  imports: [LimitsModule],
  controllers: [UsageAnalyticsController, PlatformUsageController],
  providers: [UsageAnalyticsService],
})
export class UsageAnalyticsModule {}
