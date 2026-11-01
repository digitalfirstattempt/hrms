import { Module } from '@nestjs/common';
import { AppSettingsModule } from '../app-settings/app-settings.module.js';
import { MyOverviewService } from './my-overview.service.js';
import { PerformanceController } from './performance.controller.js';
import { PerformanceService } from './performance.service.js';
import { TeamTargetsService } from './team-targets.service.js';
import { RewardsService } from './rewards.service.js';

/**
 * Monthly targets, the leaderboard and manual rewards (T-405, D-055). The leaderboard owns no
 * table: it is counted from submissions and their stage log.
 */
@Module({
  imports: [AppSettingsModule],
  controllers: [PerformanceController],
  providers: [
    PerformanceService,
    RewardsService,
    MyOverviewService,
    TeamTargetsService,
  ],
})
export class PerformanceModule {}
