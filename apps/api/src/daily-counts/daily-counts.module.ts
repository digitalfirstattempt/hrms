import { Module } from '@nestjs/common';
import { DailyCountsController } from './daily-counts.controller.js';
import { DailyCountsService } from './daily-counts.service.js';

/** Calls and activity (T-796, F-081, D-TBD): the four counts people type in for each working day. */
@Module({
  controllers: [DailyCountsController],
  providers: [DailyCountsService],
})
export class DailyCountsModule {}
