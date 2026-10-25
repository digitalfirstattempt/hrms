import { Module } from '@nestjs/common';
import { DeductionOverridesController } from './deduction-overrides.controller.js';
import { DeductionOverridesService } from './deduction-overrides.service.js';

@Module({
  controllers: [DeductionOverridesController],
  providers: [DeductionOverridesService],
})
export class DeductionOverridesModule {}
