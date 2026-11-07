import { Module } from '@nestjs/common';
import { LimitsController } from './limits.controller.js';
import { LimitsService } from './limits.service.js';

/** Plan limits and usage (T-824, F-091, D-730 to D-734). Import it and call `LimitsService` where a write must fit the plan. */
@Module({
  controllers: [LimitsController],
  providers: [LimitsService],
  exports: [LimitsService],
})
export class LimitsModule {}
