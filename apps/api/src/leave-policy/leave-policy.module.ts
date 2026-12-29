import { Module } from '@nestjs/common';
import { LeavePolicyController } from './leave-policy.controller.js';
import { LeavePolicyService } from './leave-policy.service.js';
import { WeeklyOffOverridesController } from './weekly-off-overrides.controller.js';
import { WeeklyOffOverridesService } from './weekly-off-overrides.service.js';

/** Leave types, holidays and weekly offs (T-419, D-078). Import it to read the rules. */
@Module({
  controllers: [LeavePolicyController, WeeklyOffOverridesController],
  providers: [LeavePolicyService, WeeklyOffOverridesService],
  exports: [LeavePolicyService],
})
export class LeavePolicyModule {}
