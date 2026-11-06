import { Module } from '@nestjs/common';
import { PayrollProfitabilityController } from './payroll-profitability.controller.js';
import { PayrollProfitabilityService } from './payroll-profitability.service.js';

@Module({
  controllers: [PayrollProfitabilityController],
  providers: [PayrollProfitabilityService],
})
export class PayrollProfitabilityModule {}
