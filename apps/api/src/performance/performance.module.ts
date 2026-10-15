import { Module } from '@nestjs/common';
import { PerformanceController } from './performance.controller.js';
import { PerformanceService } from './performance.service.js';
import { RewardsService } from './rewards.service.js';

/**
 * Monthly targets, the leaderboard and manual rewards (T-405, D-055). The leaderboard owns no
 * table: it is counted from submissions and their stage log.
 */
@Module({
  controllers: [PerformanceController],
  providers: [PerformanceService, RewardsService],
})
export class PerformanceModule {}
