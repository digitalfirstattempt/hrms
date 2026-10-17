import { Module } from '@nestjs/common';
import { LeavePolicyController } from './leave-policy.controller.js';
import { LeavePolicyService } from './leave-policy.service.js';

/** Leave types, holidays and weekly offs (T-419, D-078). Import it to read the rules. */
@Module({
  controllers: [LeavePolicyController],
  providers: [LeavePolicyService],
  exports: [LeavePolicyService],
})
export class LeavePolicyModule {}
