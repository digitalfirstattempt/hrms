import { Module } from '@nestjs/common';
import { PayrollCyclePolicyController } from './payroll-cycle-policy.controller.js';
import { PayrollCyclePolicyService } from './payroll-cycle-policy.service.js';

@Module({
  controllers: [PayrollCyclePolicyController],
  providers: [PayrollCyclePolicyService],
})
export class PayrollCyclePolicyModule {}
